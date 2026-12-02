'use server'

import { withAuth } from '@/lib/with-auth'
import { PermissionAction, PermissionSubject } from '@/lib/permissions'
import { aiClient, aiFailure } from '@/lib/ai'
import { getLocale } from 'next-intl/server'
import { localeNames, type Locale } from '@/i18n/config'
import {
  workshopTools,
  executeTool,
  DB_SCHEMA,
  ALLOWED_TABLES,
  visibleTablesFor,
} from '../tools/workshop-tools'
import { getCachedMembership } from '@/lib/cached-session'
import { aiChatInputSchema } from '../Schema/aiChatSchema'
import { db } from '@/lib/db'
import { WORKSHOP_CHAT_ENABLED } from '../constants'

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface ChatSummary {
  id: string
  title: string
  updatedAt: Date
}

const MAX_TOOL_ROUNDS = 5

/** Every action starts here; a disabled feature must not answer a direct call either. */
function assertEnabled(): void {
  if (!WORKSHOP_CHAT_ENABLED) throw new Error('The workshop assistant is not available.')
}

/**
 * The chats on the /ai page are about the workshop as a whole. The ones the
 * Ask AI sheet saves belong to one vehicle or customer and are listed there
 * instead, so the two never mix.
 */
const WORKSHOP_WIDE = { vehicleId: null, customerId: null } as const

function buildSystemPrompt(locale: Locale, hiddenTables: string[]): string {
  const langNote =
    locale !== 'en'
      ? `\n\nIMPORTANT: You MUST respond entirely in ${localeNames[locale] || locale}.`
      : ''

  const hiddenNote =
    hiddenTables.length > 0
      ? `\n- These tables are NOT available to this user and must not be queried: ${hiddenTables.join(', ')}. If a question needs them, say that the user's role does not include that data`
      : ''

  return `You are a helpful AI assistant for an automotive workshop management system called TorqVoice. You can query the workshop database using the run_sql_query tool.

${DB_SCHEMA}

Guidelines:
- Write PostgreSQL SELECT queries to answer user questions
- Be concise and direct in your answers
- Format data in easy-to-read lists or tables when returning multiple items
- When showing financial data, include currency amounts
- If a query returns no results, suggest alternative searches
- You can run multiple queries if needed to answer a question
- Never make up data — only report what the queries return
- You can ONLY read data — if asked to modify data, explain that you cannot
- Always double-quote camelCase column names in SQL
- Do NOT add organization filters — they are applied automatically
- Keep queries efficient: use LIMIT, avoid SELECT * on large tables${hiddenNote}${langNote}`
}

/** Generate a short title from the first user message */
function generateTitle(content: string): string {
  const trimmed = content.trim()
  if (trimmed.length <= 50) return trimmed
  return trimmed.slice(0, 47) + '...'
}

// ─── Chat CRUD ──────────────────────────────────────────────────────────────

/** List all chats for the current user/org */
export async function listAiChats() {
  return withAuth(
    async ({ userId, organizationId }) => {
      assertEnabled()
      const chats = await db.aiChat.findMany({
        where: { userId, organizationId, ...WORKSHOP_WIDE },
        select: { id: true, title: true, updatedAt: true },
        orderBy: { updatedAt: 'desc' },
        take: 50,
      })
      return chats
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.AI_ASSISTANT },
      ],
    }
  )
}

/** Load messages for a specific chat */
export async function loadAiChat(chatId: string) {
  return withAuth(
    async ({ userId, organizationId }) => {
      assertEnabled()
      const chat = await db.aiChat.findFirst({
        where: { id: chatId, userId, organizationId, ...WORKSHOP_WIDE },
        include: {
          messages: {
            select: { role: true, content: true },
            orderBy: { createdAt: 'asc' },
          },
        },
      })
      if (!chat) throw new Error('Chat not found')
      return chat.messages as ChatMessage[]
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.AI_ASSISTANT },
      ],
    }
  )
}

/** Delete a chat */
export async function deleteAiChat(chatId: string) {
  return withAuth(
    async ({ userId, organizationId }) => {
      assertEnabled()
      await db.aiChat.deleteMany({
        where: { id: chatId, userId, organizationId, ...WORKSHOP_WIDE },
      })
      return true
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.AI_ASSISTANT },
      ],
    }
  )
}

// ─── Chat with AI ───────────────────────────────────────────────────────────

export async function aiChat(rawChatId: string | null, rawMessages: ChatMessage[]) {
  return withAuth(
    async ({ userId, organizationId, isAdmin }) => {
      assertEnabled()
      const { chatId, messages } = aiChatInputSchema.parse({
        chatId: rawChatId,
        messages: rawMessages,
      })

      // A chat id from the client is only honoured when the chat belongs to
      // this user in this workshop; otherwise messages could be appended to
      // anyone's chat. Checked before any call or write below.
      if (chatId) {
        const owned = await db.aiChat.findFirst({
          where: { id: chatId, userId, organizationId, ...WORKSHOP_WIDE },
          select: { id: true },
        })
        if (!owned) throw new Error('Chat not found')
      }

      // The role decides which tables the model may read, the same way the
      // pages decide what this user sees. Resolved once per turn.
      const membership = isAdmin ? null : await getCachedMembership(userId)
      const visible = visibleTablesFor(isAdmin, membership?.customRole?.permissions ?? [])
      const hidden = ALLOWED_TABLES.filter((t) => !visible.has(t))

      const locale = (await getLocale()) as Locale
      // The parked page has no notice of the AI in the plan, so it runs on a
      // workshop's own provider only until it has one.
      const client = await aiClient(organizationId)
      const complete = (request: Parameters<typeof client.complete>[0]) =>
        client.complete(request).catch(async (error: unknown) => {
          throw await aiFailure(error)
        })

      const systemPrompt = buildSystemPrompt(locale, hidden)

      const { messages: apiMessages } = client.fit([
        { role: 'system', content: systemPrompt },
        ...messages.map((m) => ({ role: m.role, content: m.content })),
      ])

      // Tool-calling loop
      let rounds = 0
      while (rounds < MAX_TOOL_ROUNDS) {
        rounds++

        const response = await complete({
          messages: apiMessages,
          tools: workshopTools,
          maxTokens: 3000,
          temperature: 0.3,
        })

        const choice = response.choices[0]
        if (!choice) throw new Error('No response from AI')

        const message = choice.message

        // If no tool calls, we have the final response
        if (!message.tool_calls || message.tool_calls.length === 0) {
          const assistantContent = message.content || ''

          // Persist to database
          const lastUserMsg = messages[messages.length - 1]
          if (lastUserMsg) {
            let currentChatId = chatId

            if (!currentChatId) {
              // Create new chat with title from first user message
              const firstUserMsg = messages.find((m) => m.role === 'user')
              const chat = await db.aiChat.create({
                data: {
                  title: generateTitle(firstUserMsg?.content || 'New chat'),
                  userId,
                  organizationId,
                },
              })
              currentChatId = chat.id

              // Save all previous messages if this is a new chat
              for (const msg of messages.slice(0, -1)) {
                await db.aiChatMessage.create({
                  data: { chatId: currentChatId, role: msg.role, content: msg.content },
                })
              }
            }

            // Save the latest user message and assistant response
            await db.aiChatMessage.createMany({
              data: [
                { chatId: currentChatId, role: lastUserMsg.role, content: lastUserMsg.content },
                { chatId: currentChatId, role: 'assistant', content: assistantContent },
              ],
            })

            // Update chat timestamp
            await db.aiChat.update({
              where: { id: currentChatId },
              data: { updatedAt: new Date() },
            })

            return { content: assistantContent, chatId: currentChatId }
          }

          return { content: assistantContent, chatId }
        }

        // Add assistant message with tool calls to history
        apiMessages.push(message)

        // Execute each tool call and add results
        for (const toolCall of message.tool_calls) {
          if (toolCall.type !== 'function') continue
          const fn = toolCall.function
          const args = JSON.parse(fn.arguments || '{}')
          const result = await executeTool(fn.name, args, organizationId, visible)

          apiMessages.push({
            role: 'tool',
            tool_call_id: toolCall.id,
            content: result,
          })
        }
      }

      // If we hit the limit, do one final call without tools
      const finalResponse = await complete({
        messages: apiMessages,
        maxTokens: 3000,
        temperature: 0.3,
      })

      const assistantContent = finalResponse.choices[0]?.message?.content || ''

      // Persist final response
      const lastUserMsg = messages[messages.length - 1]
      if (lastUserMsg) {
        let currentChatId = chatId
        if (!currentChatId) {
          const firstUserMsg = messages.find((m) => m.role === 'user')
          const chat = await db.aiChat.create({
            data: {
              title: generateTitle(firstUserMsg?.content || 'New chat'),
              userId,
              organizationId,
            },
          })
          currentChatId = chat.id
          for (const msg of messages.slice(0, -1)) {
            await db.aiChatMessage.create({
              data: { chatId: currentChatId, role: msg.role, content: msg.content },
            })
          }
        }
        await db.aiChatMessage.createMany({
          data: [
            { chatId: currentChatId, role: lastUserMsg.role, content: lastUserMsg.content },
            { chatId: currentChatId, role: 'assistant', content: assistantContent },
          ],
        })
        await db.aiChat.update({
          where: { id: currentChatId },
          data: { updatedAt: new Date() },
        })
        return { content: assistantContent, chatId: currentChatId }
      }

      return { content: assistantContent, chatId }
    },
    {
      requiredPermissions: [
        { action: PermissionAction.READ, subject: PermissionSubject.AI_ASSISTANT },
      ],
    }
  )
}

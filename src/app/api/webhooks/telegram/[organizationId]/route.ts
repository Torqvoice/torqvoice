import { NextResponse } from 'next/server'
import { db } from '@/lib/db'
import { restoringResponse } from '@/lib/backup/freeze-response'
import { isRestoring } from '@/lib/backup/freeze'
import { getOrgTelegramWebhookSecret, sendTelegramMessage } from '@/lib/telegram'
import { organizationTranslator } from '@/i18n/organization-translator'
import { notify } from '@/lib/notify'
import { type ReceivedItem, receivedText } from '@/lib/received-content'
import { safeEqual } from '@/lib/webhook-signatures'

interface TelegramUpdate {
  message?: {
    message_id: number
    chat: { id: number; first_name?: string; username?: string }
    from?: { id: number; first_name?: string; username?: string }
    text?: string
    /** What was written under a photo, a video or a file. */
    caption?: string
    photo?: unknown[]
    video?: unknown
    video_note?: unknown
    animation?: unknown
    voice?: unknown
    audio?: unknown
    document?: { file_name?: string }
    sticker?: { emoji?: string }
    location?: { latitude: number; longitude: number }
    venue?: { title?: string }
    contact?: { phone_number?: string; first_name?: string; last_name?: string }
  }
}

/**
 * What a message carries besides text. Telegram also reports things nobody
 * sent (a pinned message, a changed setting); those are not named here and
 * stay out of the inbox.
 */
function sentAlong(msg: NonNullable<TelegramUpdate['message']>): ReceivedItem[] {
  if (msg.photo) return [{ kind: 'photo' }]
  if (msg.video || msg.video_note || msg.animation) return [{ kind: 'video' }]
  if (msg.voice || msg.audio) return [{ kind: 'voice' }]
  if (msg.document) return [{ kind: 'file', name: msg.document.file_name }]
  if (msg.location) return [{ kind: 'location', ...msg.location, name: msg.venue?.title }]
  if (msg.contact) {
    const { first_name, last_name, phone_number } = msg.contact
    return [
      {
        kind: 'contact',
        name: [first_name, last_name].filter(Boolean).join(' '),
        phone: phone_number,
      },
    ]
  }
  return []
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ organizationId: string }> }
) {
  const { organizationId } = await params

  try {
    // Validate webhook secret from header
    const secretHeader = request.headers.get('x-telegram-bot-api-secret-token')

    if (!secretHeader) {
      // Return 200 to prevent Telegram retries
      return NextResponse.json({ ok: true })
    }

    // The secret follows the Telegram integration, so a bot connected before
    // the move and one connected after are checked the same way. Not being
    // able to read it is our fault, not a bad caller: answer 500 so Telegram
    // keeps the update and retries, rather than 200 which drops it for good.
    let secret: string | null
    try {
      secret = await getOrgTelegramWebhookSecret(organizationId)
    } catch (error) {
      console.error('[webhook/telegram] Could not read the webhook secret:', error)
      return NextResponse.json({ ok: false }, { status: 500 })
    }

    if (!secret || !safeEqual(secret, secretHeader)) {
      return NextResponse.json({ ok: true })
    }

    // A link or a message filed now would be lost under the restore; Telegram retries after it.
    if (isRestoring(organizationId)) return restoringResponse()

    // Parse the Telegram Update
    const update = (await request.json()) as TelegramUpdate
    const msg = update.message

    if (!msg?.chat?.id) {
      return NextResponse.json({ ok: true })
    }
    // A sticker stands for its emoji, which is all it says.
    const text = await receivedText(
      organizationId,
      msg.text ?? msg.caption ?? msg.sticker?.emoji,
      sentAlong(msg)
    )
    if (!text) {
      return NextResponse.json({ ok: true })
    }

    const chatId = String(msg.chat.id)
    const telegramMessageId = String(msg.message_id)

    // Handle /start deep-link command: /start {customerId}
    if (text === '/start' || text.startsWith('/start ')) {
      const customerId = text.slice('/start'.length).trim()
      if (customerId) {
        await handleStartCommand(organizationId, chatId, customerId, msg.chat.first_name)
      } else {
        // Somebody opened the bot by name rather than through a link that
        // names them, so there is nobody to link them to. Not a message to
        // file or to raise a notification for; say what to do instead.
        await handleBareStart(organizationId, chatId)
      }
      return NextResponse.json({ ok: true })
    }

    // Regular message: find customer by telegramChatId
    const customer = await db.customer.findFirst({
      where: { organizationId, telegramChatId: chatId },
      select: { id: true, name: true },
    })

    // Create inbound message record
    const message = await db.telegramMessage.create({
      data: {
        direction: 'inbound',
        chatId,
        body: text,
        status: 'received',
        telegramMessageId,
        organizationId,
        customerId: customer?.id,
      },
    })

    // Send in-app notification
    const senderName = msg.from?.first_name || msg.chat.first_name || 'Unknown'

    await notify({
      organizationId,
      type: 'telegram_inbound',
      title: 'New Telegram message',
      message: customer
        ? `${customer.name}: ${text.slice(0, 100)}`
        : `${senderName}: ${text.slice(0, 100)}`,
      entityType: 'telegram_message',
      entityId: message.id,
      entityUrl: customer
        ? `/messages?tab=telegram&customerId=${customer.id}`
        : '/settings/integrations',
    })

    return NextResponse.json({ ok: true })
  } catch (error) {
    console.error('[webhook/telegram] Error:', error)
    // Always return 200 to prevent Telegram retries
    return NextResponse.json({ ok: true })
  }
}

/**
 * What the bot says to somebody who opened it by name rather than through a
 * link that names them: there is nobody to link the chat to, so say where
 * such a link is found.
 */
async function handleBareStart(organizationId: string, chatId: string) {
  try {
    const t = await organizationTranslator(organizationId, 'telegram')
    await sendTelegramMessage(organizationId, { chatId, text: t('bot.howToConnect') })
  } catch (error) {
    console.error('[webhook/telegram] Could not answer a bare /start:', error)
  }
}

async function handleStartCommand(
  organizationId: string,
  chatId: string,
  customerId: string,
  firstName?: string
) {
  // Verify customer belongs to this organization
  const customer = await db.customer.findFirst({
    where: { id: customerId, organizationId },
    select: { id: true, name: true },
  })

  if (!customer) {
    return
  }

  // Link the Telegram chat ID to the customer
  await db.customer.update({
    where: { id: customer.id },
    data: { telegramChatId: chatId },
  })

  // Anything this chat sent before it was linked (a message sent before the
  // link was scanned, or while the webhook was down) belonged to nobody and
  // could not be seen or read. It is theirs now.
  await db.telegramMessage.updateMany({
    where: { organizationId, chatId, customerId: null },
    data: { customerId: customer.id },
  })

  // Send confirmation message back
  try {
    const t = await organizationTranslator(organizationId, 'telegram')
    await sendTelegramMessage(organizationId, {
      chatId,
      text: t('bot.linked', { name: firstName || customer.name }),
    })
  } catch (error) {
    console.error('[webhook/telegram] Failed to send confirmation:', error)
  }
}

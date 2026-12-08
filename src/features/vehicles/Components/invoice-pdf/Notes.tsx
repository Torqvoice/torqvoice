import React from 'react'
import { Text, View } from '@react-pdf/renderer'
import type { Style } from '@react-pdf/types'
import { sanitizeHtml } from '@/lib/sanitize-html'

// Simple HTML token types
type Token =
  | { type: 'open'; tag: string }
  | { type: 'close'; tag: string }
  | { type: 'selfclose'; tag: string }
  | { type: 'text'; text: string }

function tokenize(html: string): Token[] {
  const tokens: Token[] = []
  const re = /<\/([\w]+)>|<([\w]+)\s*\/?>|([^<]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null) {
    if (m[1]) tokens.push({ type: 'close', tag: m[1].toLowerCase() })
    else if (m[2]) {
      const tag = m[2].toLowerCase()
      if (tag === 'br') tokens.push({ type: 'selfclose', tag })
      else tokens.push({ type: 'open', tag })
    } else if (m[3]) {
      const text = m[3]
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&mdash;/g, '\u2014')
        .replace(/&ndash;/g, '\u2013')
      if (text) tokens.push({ type: 'text', text })
    }
  }
  return tokens
}

/** Tags drawn as their own Text or View; everything else sits inside a line of text. */
const BLOCK_TAGS = new Set(['p', 'h2', 'h3', 'ul', 'ol', 'li', 'blockquote'])

interface ASTNode {
  tag: string
  children: (ASTNode | string)[]
}

function buildAST(tokens: Token[]): (ASTNode | string)[] {
  const root: (ASTNode | string)[] = []
  const stack: ASTNode[] = []
  const current = () => (stack.length > 0 ? stack[stack.length - 1].children : root)

  for (const token of tokens) {
    if (token.type === 'text') {
      current().push(token.text)
    } else if (token.type === 'selfclose') {
      current().push({ tag: token.tag, children: [] })
    } else if (token.type === 'open') {
      const node: ASTNode = { tag: token.tag, children: [] }
      current().push(node)
      stack.push(node)
    } else if (token.type === 'close') {
      // Pop until we find the matching open tag
      while (stack.length > 0 && stack[stack.length - 1].tag !== token.tag) {
        stack.pop()
      }
      if (stack.length > 0) stack.pop()
    }
  }
  return root
}

export function HtmlToPdf({
  html,
  baseStyle,
  fontBold,
}: {
  html: string
  baseStyle: Style
  fontBold: string | string[]
}) {
  const fontSize = (baseStyle.fontSize as number) || 9
  const color = (baseStyle.color as string) || '#666'
  const lineHeight = (baseStyle.lineHeight as number) || 1.5
  const base: Style = { fontSize, color, lineHeight }

  const clean = sanitizeHtml(html)
  const tokens = tokenize(clean)
  const ast = buildAST(tokens)

  let key = 0
  const nextKey = () => `n${key++}`

  function renderNodes(nodes: (ASTNode | string)[]): React.ReactNode[] {
    return nodes.map((node) => {
      if (typeof node === 'string') return node
      return renderNode(node)
    })
  }

  /**
   * Children of a View. react-pdf draws text only inside a Text, so a run of
   * loose words, bold or line breaks between the blocks goes into one. Notes
   * written as plain lines with <br> and no <p> (as AI Write saves them)
   * printed only their line breaks before: an empty, page-long Notes box.
   */
  function renderBlocks(nodes: (ASTNode | string)[]): React.ReactNode[] {
    const out: React.ReactNode[] = []
    let run: (ASTNode | string)[] = []
    const flush = () => {
      // Whitespace between two blocks was never drawn and still is not.
      if (run.some((n) => typeof n !== 'string' || n.trim() !== '')) {
        out.push(
          <Text key={nextKey()} style={base}>
            {renderNodes(run)}
          </Text>
        )
      }
      run = []
    }
    for (const node of nodes) {
      if (typeof node !== 'string' && BLOCK_TAGS.has(node.tag)) {
        flush()
        out.push(renderNode(node))
      } else {
        run.push(node)
      }
    }
    flush()
    return out
  }

  function renderNode(node: ASTNode): React.ReactNode {
    const k = nextKey()
    // A quote lays its children out as blocks itself; rendering them here too
    // would draw every nested quote twice, and twice again per level.
    const children = node.tag === 'blockquote' ? [] : renderNodes(node.children)

    switch (node.tag) {
      case 'p':
        return (
          <Text key={k} style={{ ...base, marginBottom: 3 }}>
            {children}
          </Text>
        )
      case 'strong':
      case 'b':
        return (
          <Text key={k} style={{ fontFamily: fontBold }}>
            {children}
          </Text>
        )
      case 'em':
      case 'i':
        // The embedded families carry no italic face, and react-pdf throws
        // rather than substituting one, so emphasis prints in the regular cut.
        return <Text key={k}>{children}</Text>
      case 'u':
        return (
          <Text key={k} style={{ textDecoration: 'underline' }}>
            {children}
          </Text>
        )
      case 'h2':
        return (
          <Text
            key={k}
            style={{
              ...base,
              fontSize: fontSize + 3,
              fontFamily: fontBold,
              marginBottom: 3,
              marginTop: 4,
            }}
          >
            {children}
          </Text>
        )
      case 'h3':
        return (
          <Text
            key={k}
            style={{
              ...base,
              fontSize: fontSize + 1.5,
              fontFamily: fontBold,
              marginBottom: 2,
              marginTop: 3,
            }}
          >
            {children}
          </Text>
        )
      case 'ul':
        return (
          <View key={k} style={{ marginLeft: 8, marginBottom: 3 }}>
            {children}
          </View>
        )
      case 'ol': {
        let idx = 0
        return (
          <View key={k} style={{ marginLeft: 8, marginBottom: 3 }}>
            {node.children.map((child) => {
              if (typeof child === 'string') return null
              if (child.tag !== 'li') return null
              idx++
              const ck = nextKey()
              return (
                <View key={ck} style={{ flexDirection: 'row', marginBottom: 1 }}>
                  <Text style={{ ...base, width: 12 }}>{idx}.</Text>
                  <Text style={{ ...base, flex: 1 }}>{renderNodes(child.children)}</Text>
                </View>
              )
            })}
          </View>
        )
      }
      case 'li':
        return (
          <View key={k} style={{ flexDirection: 'row', marginBottom: 1 }}>
            <Text style={{ ...base, width: 8 }}>{'\u2022'}</Text>
            <Text style={{ ...base, flex: 1 }}>{children}</Text>
          </View>
        )
      case 'blockquote':
        return (
          <View
            key={k}
            style={{
              borderLeftWidth: 2,
              borderLeftColor: color,
              paddingLeft: 6,
              marginBottom: 3,
              opacity: 0.8,
            }}
          >
            {renderBlocks(node.children)}
          </View>
        )
      case 'br':
        return <Text key={k}>{'\n'}</Text>
      default:
        return <React.Fragment key={k}>{children}</React.Fragment>
    }
  }

  return <View>{renderBlocks(ast)}</View>
}

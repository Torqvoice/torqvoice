import React from 'react'
import { Circle, Image, Path, Svg, Text, View } from '@react-pdf/renderer'
import type { Style } from '@react-pdf/types'
import { HtmlToPdf } from '@/features/vehicles/Components/invoice-pdf/Notes'
import { withScriptFallback } from '@/features/vehicles/Components/invoice-pdf/scriptFallback'
import type { BoxStyle, Node, TextStyle } from '../Spec/documentSpec'
import { DEFAULT_LINE_HEIGHT, type IsLong, longByLength, widthOf, wrapPieces } from './measure'

/**
 * The document model drawn in react-pdf.
 *
 * The same walker as renderHtml, wearing paper: it knows how to draw a stack,
 * a row, a text run, an image, a table and a rich-text fragment, and nothing
 * at all about invoices. Whatever the designer showed, this prints, because
 * both read the very same nodes.
 */

/** The families the PDFs embed, keyed by the names the model stores. */
const PDF_FAMILY: Record<string, string> = {
  Helvetica: 'Roboto',
  'Times-Roman': 'Noto Serif',
  Courier: 'Noto Sans Mono',
  'Open Sans': 'Open Sans',
  Lato: 'Lato',
  Montserrat: 'Montserrat',
  'PT Sans': 'PT Sans',
}

/** The embedded family for a stored name, with the Arabic face behind it. */
export function pdfFamily(name?: string): string[] {
  return withScriptFallback(PDF_FAMILY[name || 'Helvetica'] || 'Roboto')
}

export function textStylePdf(style: TextStyle | undefined, base: TextStyle): Style {
  const merged = { ...base, ...style }
  return {
    color: merged.color,
    fontFamily: pdfFamily(merged.fontFamily),
    fontWeight: merged.bold ? 700 : 400,
    // No fontStyle: the embedded families carry no italic face, and react-pdf
    // refuses to substitute one rather than falling back.
    fontSize: merged.fontSize,
    ...(merged.align ? { textAlign: merged.align } : {}),
    ...(merged.uppercase ? { textTransform: 'uppercase' as const } : {}),
    ...(merged.letterSpacing !== undefined ? { letterSpacing: merged.letterSpacing } : {}),
    lineHeight: merged.lineHeight ?? DEFAULT_LINE_HEIGHT,
  }
}

function boxStylePdf(style?: BoxStyle): Style {
  if (!style) return {}
  const padding =
    style.padding === undefined
      ? {}
      : typeof style.padding === 'number'
        ? { padding: style.padding }
        : {
            paddingTop: style.padding.top,
            paddingRight: style.padding.right,
            paddingBottom: style.padding.bottom,
            paddingLeft: style.padding.left,
          }
  return {
    ...(style.background ? { backgroundColor: style.background } : {}),
    ...(style.borderWidth
      ? { borderWidth: style.borderWidth, borderColor: style.borderColor }
      : {}),
    ...(style.radius ? { borderRadius: style.radius } : {}),
    ...padding,
  }
}

const JUSTIFY = {
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  between: 'space-between',
} as const

const ALIGN = { start: 'flex-start', center: 'center', end: 'flex-end' } as const

/**
 * Draw one node. `base` is the block's inherited text look; react-pdf has no
 * style cascade across views, so it is carried down by hand.
 */
// What counts as a long word, and the pieces it breaks into, are shared with
// the measuring (measure.ts), so the height estimated is the height drawn.
export { wrapPieces }

/**
 * Text that may wrap inside a word. react-pdf breaks lines only at spaces,
 * and a break it makes inside a word prints a hyphen that is not in a serial
 * number. Each piece is its own text in a wrapping row instead: words whole,
 * a long word one character at a time, so it wraps where the column ends and
 * reads exactly as typed. Text without a long word prints as plain text.
 */
function BreakableText({ text, style, isLong }: { text: string; style: Style; isLong: IsLong }) {
  if (!text || !text.split(/\s+/).some(isLong)) return <Text style={style}>{text}</Text>
  return (
    <View>
      {text.split('\n').map((paragraph, l) => {
        const pieces = wrapPieces(paragraph, isLong)
        return (
          <View key={l} style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {(pieces.length ? pieces : [' ']).map((piece, p) => (
              <Text key={p} style={style}>
                {piece}
              </Text>
            ))}
          </View>
        )
      })}
    </View>
  )
}

export function RenderNodePdf({ node, base }: { node: Node; base: TextStyle }): React.ReactNode {
  switch (node.kind) {
    case 'stack': {
      const gap = node.gap ?? 0
      const children = node.children
        .map((child, i) => ({ child, i }))
        .filter(({ child }) => !(child.kind === 'text' && !child.text))
      // A picture behind the content, cropped to cover the box. react-pdf has no background images, so it is an image
      // laid under the children, clipped to the box's corners. Only the
      // raster forms react-pdf can draw; anything else prints the plain box.
      const backdrop = node.style?.backgroundImage
      const drawBackdrop = !!backdrop && /^data:image\/(jpeg|png);base64,/.test(backdrop)
      return (
        <View
          style={{
            ...boxStylePdf(node.style),
            ...(drawBackdrop ? { position: 'relative', overflow: 'hidden' } : {}),
          }}
        >
          {drawBackdrop ? (
            <Image
              src={backdrop}
              style={{
                position: 'absolute',
                top: 0,
                left: 0,
                right: 0,
                bottom: 0,
                objectFit: 'cover',
                ...(node.style?.radius ? { borderRadius: node.style.radius } : {}),
              }}
            />
          ) : null}
          {children.map(({ child, i }, index) => (
            <View key={child.id ?? i} style={index > 0 && gap ? { marginTop: gap } : {}}>
              <RenderNodePdf node={child} base={base} />
            </View>
          ))}
        </View>
      )
    }

    case 'row':
      return (
        <View
          style={{
            flexDirection: 'row',
            justifyContent: JUSTIFY[node.justify ?? 'start'],
            alignItems: ALIGN[node.align ?? 'start'],
            ...(node.gap ? { gap: node.gap } : {}),
            ...boxStylePdf(node.style),
          }}
        >
          {node.children.map((child, i) => (
            <View
              key={child.node.id ?? i}
              style={
                child.width === 'flex' ? { flex: 1 } : child.width ? { width: child.width } : {}
              }
            >
              <RenderNodePdf node={child.node} base={base} />
            </View>
          ))}
        </View>
      )

    case 'text':
      if (!node.text) return null
      if (node.breakWordsAt) {
        const room = node.breakWordsAt
        return (
          <BreakableText
            text={node.text}
            style={textStylePdf(node.style, base)}
            isLong={(word) => widthOf(word, { ...base, ...node.style }, base.fontSize ?? 9) > room}
          />
        )
      }
      return <Text style={textStylePdf(node.style, base)}>{node.text}</Text>

    case 'richtext':
      return (
        <HtmlToPdf
          html={node.html}
          baseStyle={{
            fontSize: node.style?.fontSize ?? base.fontSize ?? 9,
            color: node.style?.color ?? base.color ?? '#666666',
            lineHeight: node.style?.lineHeight ?? 1.5,
          }}
          fontBold={pdfFamily(node.style?.fontFamily ?? base.fontFamily)}
        />
      )

    case 'image':
      return (
        <View
          style={{
            flexDirection: 'row',
            justifyContent:
              node.align === 'center'
                ? 'center'
                : node.align === 'left'
                  ? 'flex-start'
                  : 'flex-end',
          }}
        >
          <Image
            src={node.src}
            style={{
              maxWidth: node.maxWidth,
              maxHeight: node.maxHeight,
              objectFit: 'contain',
              // react-pdf reserves the image's layout box at maxWidth and
              // floats the scaled picture inside it; without this the picture
              // centers in that box and drifts off its alignment edge.
              objectPosition:
                node.align === 'center' ? 'center' : node.align === 'left' ? 'left' : 'right',
            }}
          />
        </View>
      )

    case 'drawing':
      // Vector shapes, so the sheet prints crisp; it fills the width it is
      // given and keeps its aspect, as the height estimate assumes. The box
      // states its height and never breaks: without the height, react-pdf
      // squeezed the sheet into a page's remainder rather than moving it.
      return (
        <View wrap={false} style={{ width: '100%', height: node.height }}>
          <Svg
            width="100%"
            height={node.height}
            viewBox={`0 ${node.viewBoxY ?? 0} ${node.viewBox[0]} ${node.viewBox[1]}`}
            preserveAspectRatio="xMidYMid meet"
          >
            {node.shapes.map((shape, i) => {
              if (shape.type === 'path') {
                return (
                  <Path
                    key={i}
                    d={shape.d}
                    stroke={shape.stroke}
                    strokeWidth={shape.strokeWidth}
                    fill={shape.fill ?? 'none'}
                    strokeDasharray={shape.dash?.join(' ')}
                    opacity={shape.opacity}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                  />
                )
              }
              if (shape.type === 'circle') {
                return (
                  <Circle
                    key={i}
                    cx={shape.cx}
                    cy={shape.cy}
                    r={shape.r}
                    stroke={shape.stroke}
                    strokeWidth={shape.strokeWidth}
                    fill={shape.fill ?? 'none'}
                    opacity={shape.opacity}
                  />
                )
              }
              return (
                <Text
                  key={i}
                  x={shape.x}
                  y={shape.y}
                  fill={shape.fill}
                  textAnchor={shape.anchor ?? 'start'}
                  style={{
                    fontSize: shape.size,
                    fontFamily: pdfFamily(base.fontFamily),
                    fontWeight: shape.bold ? 700 : 400,
                  }}
                >
                  {shape.text}
                </Text>
              )
            })}
          </Svg>
        </View>
      )

    case 'table': {
      const last = node.columns.length - 1
      const cell = (width: number | 'flex', index: number): Style => ({
        ...(width === 'flex' ? { flex: 1 } : { width }),
        // The gap is padding inside every cell but the last, so the columns
        // keep their widths and the text keeps clear of its neighbour.
        ...(node.columnGap && index < last ? { paddingRight: node.columnGap } : {}),
        ...(node.columns[index].gap ? { paddingRight: node.columns[index].gap } : {}),
      })
      const headerText = textStylePdf(node.headerStyle, base)
      // Whether a word is wider than the column it is in: measured for a
      // column of fixed width, by its length for one that shares the rest.
      const longIn =
        (index: number, style: TextStyle | undefined): IsLong =>
        (word) => {
          const { width, breakWordsAt } = node.columns[index]
          if (breakWordsAt)
            return widthOf(word, { ...base, ...style }, base.fontSize ?? 9) > breakWordsAt
          if (width === 'flex') return longByLength(word)
          const room = width - (node.columnGap && index < last ? node.columnGap : 0)
          return widthOf(word, { ...base, ...style }, base.fontSize ?? 9) > room
        }
      const borderColor = node.style?.borderColor ?? '#eceef1'
      let band = 0
      return (
        <View style={boxStylePdf(node.style)}>
          <View
            fixed={node.repeatHeader || undefined}
            style={{
              flexDirection: 'row',
              paddingVertical: node.headerPadding ?? 6,
              paddingHorizontal: 8,
              ...(node.headerStyle?.background
                ? { backgroundColor: node.headerStyle.background }
                : {}),
            }}
          >
            {node.columns.map((column, index) =>
              node.breakLongWords ? (
                // A heading in a long language ("Produksjonsår" over a year)
                // wraps in its column rather than over the next one.
                <View key={column.key} style={cell(column.width, index)}>
                  <BreakableText
                    text={column.label}
                    style={{ ...headerText, textAlign: column.align }}
                    isLong={longIn(index, node.headerStyle)}
                  />
                </View>
              ) : (
                <Text
                  key={column.key}
                  style={{ ...headerText, ...cell(column.width, index), textAlign: column.align }}
                >
                  {column.label}
                </Text>
              )
            )}
          </View>
          {node.rows.flatMap((row, i) => {
            const struck = node.strikeKey ? !!row[node.strikeKey] : false
            const heading = node.groupKey ? row[node.groupKey] : undefined
            const emphasis = node.emphasisKey ? !!row[node.emphasisKey] : false
            // Banding counts the lines, not the headings between them, so a
            // group never starts on a band because of how many came before.
            const banded = !!node.stripe && !heading && band++ % 2 === 1
            // Rules are their own elements between rows, and they overlap both
            // neighbours by a hair: PDF viewers leave antialiasing seams
            // between rectangles that merely touch, which showed as white
            // slivers around every banded row. A banded background paints
            // after the rule and covers the overlap, so the rule still
            // measures exactly its width. The outer border already closes the
            // table's bottom.
            const rule =
              i < node.rows.length - 1 || !node.style?.borderWidth ? (
                <View
                  key={`rule-${i}`}
                  style={{
                    // Below the last row nothing paints the overlap back, so
                    // the trailing rule keeps only its upper extension.
                    height: (node.ruleWidth ?? 0.75) + (i === node.rows.length - 1 ? 0.35 : 0.7),
                    marginTop: -0.35,
                    marginBottom: i === node.rows.length - 1 ? 0 : -0.35,
                    backgroundColor: borderColor,
                  }}
                />
              ) : null
            // A row moves to the next page whole. Split, its second half was
            // laid out without the columns' widths and printed its cells
            // shifted across the table.
            const body = (
              <View
                key={`${row[node.columns[0].key]}-${i}`}
                wrap={false}
                style={{
                  flexDirection: 'row',
                  alignItems: 'flex-start',
                  paddingVertical: node.rowPadding ?? 5,
                  paddingHorizontal: 8,
                  ...(banded
                    ? { backgroundColor: node.stripe }
                    : node.rowBackground
                      ? { backgroundColor: node.rowBackground }
                      : {}),
                  ...(struck ? { opacity: 0.5 } : {}),
                }}
              >
                {heading ? (
                  <View style={{ flex: 1 }}>
                    <Text style={{ ...textStylePdf({ bold: true }, base) }}>{heading}</Text>
                  </View>
                ) : null}
                {heading
                  ? null
                  : node.columns.map((column, index) => {
                      const textStyle = {
                        ...textStylePdf(emphasis ? { bold: true } : undefined, base),
                        textAlign: column.align,
                        ...(struck ? { textDecoration: 'line-through' as const } : {}),
                      }
                      const value = row[column.key]
                      return (
                        <View key={column.key} style={cell(column.width, index)}>
                          {node.breakLongWords || column.breakWordsAt ? (
                            <BreakableText
                              text={value}
                              style={textStyle}
                              isLong={longIn(index, emphasis ? { bold: true } : undefined)}
                            />
                          ) : (
                            <Text style={textStyle}>{value}</Text>
                          )}
                          {node.subKey && column.width === 'flex' && row[node.subKey] ? (
                            <Text
                              style={{
                                ...textStylePdf(undefined, base),
                                fontSize: (base.fontSize ?? 9) * 0.85,
                                opacity: 0.6,
                              }}
                            >
                              {row[node.subKey]}
                            </Text>
                          ) : null}
                        </View>
                      )
                    })}
              </View>
            )
            return rule ? [body, rule] : [body]
          })}
        </View>
      )
    }

    case 'spacer':
      return (
        <View
          style={{ height: node.height, ...(node.color ? { backgroundColor: node.color } : {}) }}
        />
      )

    default:
      return null
  }
}

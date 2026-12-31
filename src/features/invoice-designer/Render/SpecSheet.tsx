'use client'

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Anchor, Block, DocumentSpec } from '../Spec/documentSpec'
import { BLOCK_GAP, layoutDocument, marginOf } from './layoutEngine'
import { type TableSlice, type TableSplit, measureTable, sliceBlock, tableOf } from './splitTable'
import { RenderNode, textCss } from './renderHtml'
import { fontStack } from '../Components/types'
import './documentFonts.css'

/**
 * The document, drawn to be read: the same measuring and the same layout
 * engine as the designer's canvas, with nothing to drag. This is what a
 * customer opening a shared invoice sees, and it is the saved design to the
 * point, hand placements and all, because it is built from the same spec.
 *
 * The sheet scales to the width it is given, the way a PDF viewer fits a
 * page.
 */

const SHADOW_SHADES = ['rgba(0,0,0,0.13)', 'rgba(0,0,0,0.07)', 'rgba(0,0,0,0.03)']
/** How wide each pale line is on the paper that waits for its blocks. */
const LOADING_LINES = ['34%', '20%', '100%', '93%', '97%', '62%']
const PAPER_SHADOW = '0 1px 3px rgba(26,29,33,0.12), 0 10px 28px rgba(26,29,33,0.14)'

/**
 * Printed from the browser, each sheet is a page of its own. On screen the
 * sheets are scaled to fit with a CSS transform, and a browser does not split
 * a transformed box across printed pages: it cut through it wherever a paper
 * ended, so a note lost the lines that fell between two pages and a line of
 * text could be sliced in half. In print the transform is off and the sheets
 * are each a page of their own, never split. The page margin is set here,
 * so the zoom is known to fit: 10 mm leaves at least 718 by 979 px on A4 and
 * Letter, and a 595 by 842 sheet at 1.1 is 655 by 926.
 */
const PRINT_CSS = `@media print {
  @page { margin: 10mm; }
  [data-spec-pages] { height: auto !important; }
  [data-spec-pages] > div { transform: none !important; gap: 0 !important; zoom: 1.1; }
  [data-spec-sheet] { box-shadow: none !important; break-inside: avoid; }
  [data-spec-sheet] + [data-spec-sheet] { break-before: page; }
}`

export function SpecSheet({ spec }: { spec: DocumentSpec }) {
  const measureRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const [heights, setHeights] = useState<number[]>([])
  // The rows of each long table, so the sheet can cut it across pages.
  const [splits, setSplits] = useState<(TableSplit | null)[]>([])
  const [, setMeasureTick] = useState(0)
  const [scale, setScale] = useState(1)
  /**
   * False until the blocks have been measured and the sheet fitted once,
   * which takes a browser. The server knows neither, so its HTML has every
   * row at the top margin, one over the other, on a sheet at full size, and
   * that is what a customer's phone showed until hydration. It never goes
   * back to false: later measurements move what is already in place.
   */
  const [ready, setReady] = useState(false)

  const contentWidth = spec.page.width - spec.page.margin.left - spec.page.margin.right
  const colWidth = (contentWidth - BLOCK_GAP) / 2

  const widthFor = useCallback(
    (block: Block) => {
      if (block.placement.mode === 'anchored') {
        return block.placement.anchor.width ?? contentWidth
      }
      if (block.placement.mode === 'pinned') return contentWidth
      const m = marginOf(block)
      const lane = block.placement.mode === 'flow' && block.placement.column
      return (lane ? colWidth : contentWidth) - m.left - m.right
    },
    [contentWidth, colWidth]
  )

  useLayoutEffect(() => {
    const node = measureRef.current
    if (!node) return
    const children = Array.from(node.children) as HTMLElement[]
    const next = children.map((child) => child.offsetHeight)
    setHeights((prev) =>
      prev.length === next.length && prev.every((h, i) => h === next[i]) ? prev : next
    )
    const nextSplits = spec.blocks.map((block, i) =>
      block.placement.mode === 'flow' && tableOf(block.content) ? measureTable(children[i]) : null
    )
    setSplits((prev) => (JSON.stringify(prev) === JSON.stringify(nextSplits) ? prev : nextSplits))
    // With the heights, so the sheet is let through in the render that
    // places its blocks and the browser never paints the one before it.
    setReady(true)
  })

  // Late images and webfonts change the heights without causing a render.
  useEffect(() => {
    const node = measureRef.current
    if (!node) return
    const bump = () => setMeasureTick((t) => t + 1)
    const images = Array.from(node.querySelectorAll('img')).filter((img) => !img.complete)
    for (const img of images) img.addEventListener('load', bump)
    document.fonts?.ready.then(bump).catch(() => {
      // A font that never arrives leaves the fallback metrics, which is fine.
    })
    return () => {
      for (const img of images) img.removeEventListener('load', bump)
    }
  }, [spec])

  // Fit the sheet to the container, like a PDF viewer fits a page: smaller
  // screens shrink it, wider pages grow it, so it always spans the content.
  // Before the first paint, so the sheet is never shown at the wrong size.
  useLayoutEffect(() => {
    const frame = frameRef.current
    if (!frame) return
    const fit = () => setScale(frame.clientWidth / spec.page.width || 1)
    fit()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(fit)
    observer.observe(frame)
    return () => observer.disconnect()
  }, [spec.page.width])

  const heightOf = (id: string) => {
    const index = spec.blocks.findIndex((b) => b.id === id)
    return heights[index] ?? 0
  }
  const splitOf = (id: string) => splits[spec.blocks.findIndex((b) => b.id === id)] ?? null
  const layout = layoutDocument(spec, heightOf, { splitOf })

  const anchored = spec.blocks.filter((b) => b.placement.mode === 'anchored')
  const pinned = spec.blocks.filter((b) => b.placement.mode === 'pinned')

  const marginCss = (block: Block): React.CSSProperties => {
    const m = marginOf(block)
    return block.margin
      ? { marginTop: m.top, marginRight: m.right, marginBottom: m.bottom, marginLeft: m.left }
      : {}
  }

  const chrome = (pageNumber: number) => {
    if (!spec.frame) return null
    const { side, railWidth, bandHeight, color, borderColor, shadow, radius } = spec.frame
    return (
      <>
        {pageNumber === 1 && (
          <div
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              top: 0,
              height: bandHeight,
              background: color,
            }}
          />
        )}
        <div
          style={{
            position: 'absolute',
            [side]: 0,
            top: 0,
            bottom: 0,
            width: railWidth,
            background: color,
          }}
        />
        {pageNumber === 1 && radius > 0 && (
          /* The fillet where the rail meets the band: a square of frame color
             with the sheet rounded back out of it, the border stroke and the
             shadow bands wrapping the curve so they meet the straight runs. */
          <div
            style={{
              position: 'absolute',
              [side]: railWidth,
              top: bandHeight,
              width: radius,
              height: radius,
              background: color,
            }}
          >
            <div
              style={{
                position: 'absolute',
                top: 0,
                [side]: 0,
                width: radius,
                height: radius,
                background: spec.page.background || '#ffffff',
                [side === 'left' ? 'borderTopLeftRadius' : 'borderTopRightRadius']: radius,
              }}
            />
            {shadow > 0 &&
              SHADOW_SHADES.map((shade, i) => {
                const step = shadow / SHADOW_SHADES.length
                const inset = (borderColor ? 1 : 0) + i * step
                const size = radius - inset
                if (size <= 0) return null
                return (
                  <div
                    key={shade}
                    style={{
                      position: 'absolute',
                      top: inset,
                      [side]: inset,
                      width: size,
                      height: size,
                      [side === 'left' ? 'borderTopLeftRadius' : 'borderTopRightRadius']: size,
                      borderTop: `${step}px solid ${shade}`,
                      [side === 'left' ? 'borderLeft' : 'borderRight']: `${step}px solid ${shade}`,
                    }}
                  />
                )
              })}
            {borderColor && (
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  [side]: 0,
                  width: radius,
                  height: radius,
                  [side === 'left' ? 'borderTopLeftRadius' : 'borderTopRightRadius']: radius,
                  borderTop: `1px solid ${borderColor}`,
                  [side === 'left' ? 'borderLeft' : 'borderRight']: `1px solid ${borderColor}`,
                }}
              />
            )}
          </div>
        )}
        <div
          style={{
            position: 'absolute',
            [side]: railWidth,
            top: pageNumber === 1 ? bandHeight + radius : 0,
            bottom: 0,
            display: 'flex',
            flexDirection: side === 'right' ? 'row-reverse' : 'row',
          }}
        >
          {borderColor && <div style={{ width: 1, background: borderColor }} />}
          {shadow > 0 &&
            SHADOW_SHADES.map((shade) => (
              <div
                key={shade}
                style={{ width: shadow / SHADOW_SHADES.length, background: shade }}
              />
            ))}
        </div>
        {pageNumber === 1 && (
          <div
            style={{
              position: 'absolute',
              left: side === 'left' ? railWidth + radius : 0,
              right: side === 'right' ? railWidth + radius : 0,
              top: bandHeight,
              display: 'flex',
              flexDirection: 'column',
            }}
          >
            {borderColor && <div style={{ height: 1, background: borderColor }} />}
            {shadow > 0 &&
              SHADOW_SHADES.map((shade) => (
                <div
                  key={shade}
                  style={{ height: shadow / SHADOW_SHADES.length, background: shade }}
                />
              ))}
          </div>
        )}
      </>
    )
  }

  const blockBody = (block: Block, extra: React.CSSProperties = {}) => (
    <div key={block.id} style={{ ...textCss(block.text), ...extra }}>
      <RenderNode node={block.content} />
    </div>
  )

  // One piece of a long table: the first keeps the block's top margin, the
  // last its bottom one.
  const slicedBody = (block: Block, slice: TableSlice) =>
    blockBody(sliceBlock(block, slice), {
      ...marginCss(block),
      ...(slice.first ? {} : { marginTop: 0 }),
      ...(slice.to < (tableOf(block.content)?.rows.length ?? 0) ? { marginBottom: 0 } : {}),
    })

  const sheet = (pageNumber: number) => (
    <div
      key={pageNumber}
      data-spec-sheet=""
      style={{
        position: 'relative',
        width: spec.page.width,
        height: spec.page.height,
        background: spec.page.background || '#ffffff',
        overflow: 'hidden',
        fontFamily: fontStack(spec.page.fontFamily),
        color: spec.page.text,
        fontSize: spec.page.fontSize,
        // The sheet is its own paper on the page; it carries its own shadow
        // rather than being set inside a card.
        boxShadow: PAPER_SHADOW,
        borderRadius: 2,
      }}
    >
      {chrome(pageNumber)}

      {layout.rows
        .filter((r) => r.page === pageNumber)
        .map((r) => {
          const row = r.row
          return (
            <div
              key={`${r.index}-${r.page}-${r.y}-${r.lane ? `${r.lane.side}-${r.lane.ids.join()}` : (r.slice?.from ?? 0)}`}
              style={{
                position: 'absolute',
                left: spec.page.margin.left,
                top: r.y,
                width: contentWidth,
              }}
            >
              {row.type === 'single' ? (
                r.slice ? (
                  slicedBody(row.block, r.slice)
                ) : (
                  blockBody(row.block, marginCss(row.block))
                )
              ) : r.lane ? (
                // One block of a pair whose lane holds a cut table, or one
                // piece of that table, at the spot the layout gave it.
                <div
                  style={{
                    marginLeft: r.lane.side === 'right' ? colWidth + BLOCK_GAP : 0,
                    width: colWidth,
                  }}
                >
                  {[...row.left, ...row.right]
                    .filter((block) => r.lane?.ids.includes(block.id))
                    .map((block) =>
                      r.slice ? slicedBody(block, r.slice) : blockBody(block, marginCss(block))
                    )}
                </div>
              ) : (
                <div style={{ display: 'flex', gap: BLOCK_GAP, alignItems: 'flex-start' }}>
                  {(['left', 'right'] as const).map((side) => (
                    <div
                      key={side}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: BLOCK_GAP,
                        marginTop: r.laneOffsets[side] || undefined,
                      }}
                    >
                      {row[side].map((block) => blockBody(block, marginCss(block)))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        })}

      {anchored
        .filter(
          (b) =>
            (b.placement.mode === 'anchored' ? (b.placement.anchor.page ?? 1) : 1) === pageNumber
        )
        .map((b) => {
          const anchor = (b.placement as { anchor: Anchor }).anchor
          return blockBody(b, {
            position: 'absolute',
            left: anchor.x,
            top: anchor.y,
            width: anchor.width,
          })
        })}

      {pinned.map((b) =>
        blockBody(b, {
          position: 'absolute',
          left: spec.page.margin.left,
          bottom: spec.page.margin.bottom / 2,
          width: contentWidth,
        })
      )}
    </div>
  )

  return (
    // Left to right like the printed PDF, whatever the page around it: an
    // Arabic share page would otherwise mirror the sheet and reorder Latin
    // values such as "+1 (555) 201-3344" and "1824 Maple Ave".
    <div ref={frameRef} dir="ltr">
      {/* Laid out but not shown, to measure every block at print width. The
          box around it has no size and cuts off what is in it: the blocks are
          wider than a phone, and hidden or not they made the whole page wider
          than the screen, so it slid sideways and stood off centre. */}
      <div aria-hidden style={{ position: 'absolute', width: 0, height: 0, overflow: 'hidden' }}>
        <div
          ref={measureRef}
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            pointerEvents: 'none',
            visibility: 'hidden',
            fontFamily: fontStack(spec.page.fontFamily),
            fontSize: spec.page.fontSize,
          }}
        >
          {spec.blocks.map((block) => (
            <div key={block.id} style={{ width: widthFor(block), ...textCss(block.text) }}>
              <RenderNode node={block.content} />
            </div>
          ))}
        </div>
      </div>

      {/* The paper waiting for its blocks: the first page's size by CSS
          alone, since nothing else runs before hydration, with a few pale
          lines where the document starts. The sheet takes its place exactly. */}
      {!ready && (
        <div
          aria-hidden
          data-sheet-loading
          style={{
            width: '100%',
            aspectRatio: `${spec.page.width} / ${spec.page.height}`,
            boxSizing: 'border-box',
            padding: `${(spec.page.margin.top / spec.page.width) * 100}% ${
              (spec.page.margin.right / spec.page.width) * 100
            }% 0 ${(spec.page.margin.left / spec.page.width) * 100}%`,
            background: spec.page.background || '#ffffff',
            boxShadow: PAPER_SHADOW,
            borderRadius: 2,
          }}
        >
          <div
            className="animate-pulse motion-reduce:animate-none"
            style={{ display: 'flex', flexDirection: 'column', gap: 9 }}
          >
            {LOADING_LINES.map((width) => (
              <div
                key={width}
                style={{
                  width,
                  height: 8,
                  borderRadius: 2,
                  background: spec.page.text,
                  opacity: 0.1,
                }}
              />
            ))}
          </div>
        </div>
      )}

      <style>{PRINT_CSS}</style>
      <div
        data-spec-pages=""
        aria-busy={ready ? undefined : true}
        style={
          ready
            ? {
                height:
                  layout.pageCount * spec.page.height * scale + (layout.pageCount - 1) * 12 * scale,
              }
            : // Kept in the page so it is the same element before and after,
              // out of sight and taking no room while the paper stands in.
              { height: 0, overflow: 'hidden', visibility: 'hidden' }
        }
      >
        <div
          style={{
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
            display: 'flex',
            flexDirection: 'column',
            gap: 12,
            width: spec.page.width,
          }}
        >
          {Array.from({ length: layout.pageCount }, (_, i) => sheet(i + 1))}
        </div>
      </div>
    </div>
  )
}

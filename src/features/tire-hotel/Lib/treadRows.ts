import type { TreadRow } from '../Components/TreadEntry'
import { thirtySecondsToMm } from './tireConstants'

/**
 * The readings worth saving from the four tread boxes, in millimetres.
 *
 * An empty box is a tire nobody measured, never one worn down to 0.0 mm. It is
 * only kept when the tire was marked worn without a number.
 */
export function measurementsFromRows(rows: TreadRow[], imperial: boolean) {
  return rows
    .filter((row) => row.tread.trim() !== '' || row.condition !== 'good')
    .map((row) => {
      const entered = row.tread.trim() === '' ? Number.NaN : Number(row.tread)
      const treadDepthMm = Number.isFinite(entered)
        ? imperial
          ? Number(thirtySecondsToMm(entered).toFixed(2))
          : entered
        : null
      return { position: row.position, treadDepthMm, condition: row.condition }
    })
}

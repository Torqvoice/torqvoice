import { linearFor, type PhotoTone } from './photoContrast'

/**
 * The faded form of a real vehicle photo, for the designer's canvas.
 *
 * On paper the server washes the photo out for the inks the design prints
 * over it (vehiclePhoto.server.ts). On the canvas those inks change with
 * every colour picked, so the same steps are written as an SVG filter around
 * the sharp copy instead: nothing to fetch, and the strength follows the
 * colours at once.
 */

/** The print's own numbers, in its 900 px wide picture. */
const WIDTH = 900
const BLUR = 6
const SATURATION = 0.45

export function fadedPhotoPreview(
  photo: { src: string; aspect: number },
  tone: PhotoTone
): string | undefined {
  // Only a picture the server prepared goes inside the drawing.
  if (!photo.src.startsWith('data:image/jpeg;base64,') || !(photo.aspect > 0)) return undefined
  const height = Math.round(WIDTH / photo.aspect)
  const { a, b } = linearFor(tone)
  const channel = (name: string) =>
    `<feFunc${name} type="linear" slope="${a}" intercept="${b / 255}"/>`
  // Drawn a little past the edges, where a blur would otherwise fade to nothing.
  const bleed = BLUR * 3
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}"><filter id="f" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${BLUR}"/><feColorMatrix type="saturate" values="${SATURATION}"/><feComponentTransfer>${channel('R')}${channel('G')}${channel('B')}</feComponentTransfer></filter><image href="${photo.src}" x="${-bleed}" y="${-bleed}" width="${WIDTH + bleed * 2}" height="${height + bleed * 2}" preserveAspectRatio="xMidYMid slice" filter="url(#f)"/></svg>`
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

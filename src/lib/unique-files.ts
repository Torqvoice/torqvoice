/**
 * A document's files, each stored file once.
 *
 * A file filed twice, as when a quote's photo was copied onto the job it
 * became, keeps its stored name, so that is what tells copies apart. The name
 * it was uploaded under does not: an iPhone calls every photo "image.jpg".
 */
export function uniqueFiles<T extends { fileUrl: string }>(files: readonly T[]): T[] {
  const seen = new Set<string>()
  return files.filter(({ fileUrl }) => {
    const stored = fileUrl.split(/[?#]/)[0].split('/').pop() || fileUrl
    if (seen.has(stored)) return false
    seen.add(stored)
    return true
  })
}

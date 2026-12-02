import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Every request to a model goes out through `aiClient`, which counts the ones
 * made on the platform's account. A caller that builds the SDK's client itself
 * would be one that could one day be handed the platform's key uncounted, so
 * the places that may are listed here and adding one means arguing for it.
 */

/** Builds an SDK client: the factory, the workshop's own provider and its test, dictation, and the metered client. */
const MAY_BUILD_A_CLIENT = [
  'src/app/api/protected/ai/transcribe/route.ts',
  'src/lib/ai-client.ts',
  'src/lib/ai.ts',
  'src/lib/platform-ai.ts',
]
/** Knows where the platform's key is kept. */
const MAY_READ_THE_KEY = ['src/lib/platform-ai.ts']

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      return entry.name === '__tests__' || entry.name === 'generated' ? [] : sources(full)
    }
    return /\.tsx?$/.test(entry.name) ? [full] : []
  })
}

const filesWith = (pattern: RegExp) =>
  sources('src')
    .filter((file) => pattern.test(fs.readFileSync(file, 'utf-8')))
    .sort()

describe('the way out to a model', () => {
  it('is one', () => {
    expect(filesWith(/new OpenAI\(|\bcreateClient\(\s*(?!\))/).filter(usesAi)).toEqual(
      MAY_BUILD_A_CLIENT
    )
  })

  it("has one reader of the platform's key", () => {
    expect(filesWith(/platformAi\.apiKey|PLATFORM_AI_ENCRYPTION_KEY|platformAi\.\$/)).toEqual(
      MAY_READ_THE_KEY
    )
  })
})

/** `createClient` is a common name; only the ones that are this one count. */
function usesAi(file: string): boolean {
  const source = fs.readFileSync(file, 'utf-8')
  return /from '(?:@\/lib\/ai|@\/lib\/ai-client|\.\/ai-client|openai)'/.test(source)
}

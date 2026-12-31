/**
 * The mail could not go out because nobody has set email up, as opposed to a
 * mail that was tried and refused. The first is fixed in the settings and
 * never by trying again, so a screen says so in different words.
 */
export class EmailNotConfiguredError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EmailNotConfiguredError'
  }
}

/** Matched by name, so a mocked or separately bundled copy still counts. */
export function isEmailNotConfigured(error: unknown): boolean {
  return error instanceof Error && error.name === 'EmailNotConfiguredError'
}

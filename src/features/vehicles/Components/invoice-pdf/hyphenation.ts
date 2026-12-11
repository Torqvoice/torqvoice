import type { Font } from '@react-pdf/renderer'

type HyphenationCallback = Parameters<typeof Font.registerHyphenationCallback>[0]

/**
 * How every PDF splits a word: it does not. Each word is one part, and that
 * part is marked as taking no hyphen.
 *
 * Returning the bare word was not enough. react-pdf gives a plain string a
 * hyphen by default and offers a break after it wherever the next character
 * is anything but a single space, so a note typed with two spaces after a
 * full stop could end a line with "worn-" and carry on below, reading as a
 * word cut in two. With no hyphen the line still ends only between words.
 */
export const keepWordsWhole: HyphenationCallback = (word) => [{ string: word, hyphen: null }]

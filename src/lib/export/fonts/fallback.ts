import notoRegularUrl from '@/assets/fonts/NotoSans-Regular.woff2?url';
import notoBoldUrl from '@/assets/fonts/NotoSans-Bold.woff2?url';
import notoItalicUrl from '@/assets/fonts/NotoSans-Italic.woff2?url';
import notoBoldItalicUrl from '@/assets/fonts/NotoSans-BoldItalic.woff2?url';
import { rangesContain, type UnicodeRange } from './faces';

/**
 * Bundled Noto Sans, used where the selected family has no glyph (Greek,
 * Cyrillic, symbols outside the self-hosted latin subsets), like a browser's
 * system fallback. It has real italic faces.
 */
export const FALLBACK_FAMILY = 'Noto Sans';

export function fallbackFontUrl(bold: boolean, italic: boolean): string {
  if (bold && italic) return notoBoldItalicUrl;
  if (bold) return notoBoldUrl;
  if (italic) return notoItalicUrl;
  return notoRegularUrl;
}

/**
 * Code points the bundled faces carry glyphs for, as inclusive ranges read
 * from their cmaps. All four faces cover the same set, which a test asserts
 * against the files themselves. The HTML export consults this list instead of
 * parsing the WOFF2 binaries, whose tables stay brotli-compressed while the
 * font engine is not loaded.
 */
export const FALLBACK_COVERAGE: UnicodeRange[] = [
  [0x0000, 0x0000], [0x000d, 0x000d], [0x0020, 0x007e],
  [0x00a0, 0x0377], [0x037a, 0x037f], [0x0384, 0x038a],
  [0x038c, 0x038c], [0x038e, 0x03a1], [0x03a3, 0x03e1],
  [0x03f0, 0x052f], [0x1ab0, 0x1ac0], [0x1c80, 0x1c88],
  [0x1d00, 0x1df9], [0x1dfb, 0x1f15], [0x1f18, 0x1f1d],
  [0x1f20, 0x1f45], [0x1f48, 0x1f4d], [0x1f50, 0x1f57],
  [0x1f59, 0x1f59], [0x1f5b, 0x1f5b], [0x1f5d, 0x1f5d],
  [0x1f5f, 0x1f7d], [0x1f80, 0x1fb4], [0x1fb6, 0x1fc4],
  [0x1fc6, 0x1fd3], [0x1fd6, 0x1fdb], [0x1fdd, 0x1fef],
  [0x1ff2, 0x1ff4], [0x1ff6, 0x1ffe], [0x2000, 0x2064],
  [0x2066, 0x2071], [0x2074, 0x208e], [0x2090, 0x209c],
  [0x20a0, 0x20bf], [0x20f0, 0x20f0], [0x2100, 0x215f],
  [0x2184, 0x2184], [0x2189, 0x2189], [0x25cc, 0x25cc],
  [0x2c60, 0x2c7f], [0x2de0, 0x2e52], [0xa640, 0xa69f],
  [0xa700, 0xa7bf], [0xa7c2, 0xa7ca], [0xa7f5, 0xa7ff],
  [0xa92e, 0xa92e], [0xab30, 0xab6b], [0xfb00, 0xfb06],
  [0xfe00, 0xfe00], [0xfe20, 0xfe2f], [0xfeff, 0xfeff],
  [0xfffc, 0xfffd],
];

/** Whether the bundled Noto Sans covers at least one of `codePoints`. */
export function fallbackCovers(codePoints: number[]): boolean {
  return codePoints.some((codePoint) => rangesContain(FALLBACK_COVERAGE, codePoint));
}

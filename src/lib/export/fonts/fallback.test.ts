import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FALLBACK_COVERAGE, fallbackCovers } from './fallback';
import { loadFontkit } from './fontkit';
import { woff2ToTrueType } from './sfnt';

const FACES = ['NotoSans-Regular', 'NotoSans-Bold', 'NotoSans-Italic', 'NotoSans-BoldItalic'] as const;
const faceBytes = (name: string) => new Uint8Array(readFileSync(resolve(process.cwd(), `src/assets/fonts/${name}.woff2`)));

describe('bundled Noto Sans fallback', () => {
  it('covers latin, greek and cyrillic, but not scripts the faces lack', () => {
    expect(fallbackCovers([0x0041, 0x03b1, 0x044f])).toBe(true);
    expect(fallbackCovers([0x0645])).toBe(false); // Arabic
    expect(fallbackCovers([0x1f600])).toBe(false); // emoji
    expect(fallbackCovers([])).toBe(false);
  });

  it('lists the exact cmap coverage of every bundled WOFF2 face', async () => {
    const fontkit = await loadFontkit();
    for (const name of FACES) {
      const font = fontkit.create(faceBytes(name));
      // fontkit lists the format 4 sentinel U+FFFF as mapped; no text uses it.
      const codePoints = [...font.characterSet].filter((codePoint) => codePoint !== 0xffff).sort((a, b) => a - b);
      const ranges: Array<[number, number]> = [];
      let start = codePoints[0];
      let previous = start;
      for (const codePoint of codePoints.slice(1)) {
        if (codePoint === previous + 1) {
          previous = codePoint;
        } else {
          ranges.push([start, previous]);
          start = previous = codePoint;
        }
      }
      ranges.push([start, previous]);
      expect(ranges, name).toEqual(FALLBACK_COVERAGE);
    }
  });

  it('converts to the TrueType the PDF engine draws and embeds', async () => {
    const fontkit = await loadFontkit();
    for (const name of FACES) {
      const direct = fontkit.create(faceBytes(name));
      const converted = fontkit.create(woff2ToTrueType(direct));
      expect(converted.numGlyphs, name).toBe(direct.numGlyphs);
      expect([...converted.characterSet].sort((a, b) => a - b), name).toEqual([...direct.characterSet].sort((a, b) => a - b));
      // Latin, a composite (é), greek and cyrillic keep ids, advances, outlines.
      for (const codePoint of [0x0041, 0x00e9, 0x03bb, 0x044f]) {
        const expected = direct.glyphForCodePoint(codePoint);
        const actual = converted.glyphForCodePoint(codePoint);
        expect(actual.id, `${name} U+${codePoint.toString(16)}`).toBe(expected.id);
        expect(actual.advanceWidth, `${name} U+${codePoint.toString(16)}`).toBe(expected.advanceWidth);
        expect(actual.path.bbox, `${name} U+${codePoint.toString(16)}`).toEqual(expected.path.bbox);
      }
    }
  });
});

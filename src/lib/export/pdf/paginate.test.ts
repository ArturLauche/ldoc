import { describe, expect, it } from 'vitest';
import type { Atom, Galley, LineAtom, TableAtom } from './galley';
import type { LayoutLine } from './inline';
import { paginate } from './paginate';

const base = { insetBefore: 0, insetAfter: 0, x: 0 };

function line(y: number, height: number, keepWithNext = false): LineAtom {
  const layout: LayoutLine = { pieces: [], width: 0, height, baseline: height, offset: 0, inset: 0 };
  return { ...base, kind: 'line', y, height, line: layout, runs: [], paragraph: { index: 0, count: 1 }, ...(keepWithNext ? { keepWithNext } : {}) };
}

function row(y: number, height: number, header = false): TableAtom {
  return {
    ...base,
    kind: 'table',
    y,
    height,
    width: 100,
    tableId: 1,
    borders: 'visible',
    cells: [],
    ...(header ? { header: true, keepWithNext: true } : {}),
  };
}

function pagesOf(atoms: Atom[]) {
  const galley: Galley = {
    atoms,
    decorations: [],
    height: 0,
    tableHeaders: new Map([[1, atoms.filter((atom): atom is TableAtom => atom.kind === 'table' && Boolean(atom.header))]]),
  };
  return paginate(galley, 100).map((page) => page.atoms.map(({ atom }) => atoms.indexOf(atom)));
}

describe('paginate', () => {
  it('keeps a heading with a table that moves to the next page', () => {
    expect(pagesOf([line(0, 80), line(80, 10, true), row(90, 30)])).toEqual([[0], [1, 2]]);
  });

  it('keeps a heading and the table header with the first body row', () => {
    expect(pagesOf([line(0, 70), line(70, 10, true), row(80, 10, true), row(90, 30)])).toEqual([[0], [1, 2, 3]]);
  });

  it('keeps a heading with the next line and leaves it when everything fits', () => {
    expect(pagesOf([line(0, 85), line(85, 10, true), line(95, 10)])).toEqual([[0], [1, 2]]);
    expect(pagesOf([line(0, 60), line(60, 10, true), row(70, 30)])).toEqual([[0, 1, 2]]);
  });

  it('drops the margin above the first atom on the first page, like every page', () => {
    const galley: Galley = {
      atoms: [line(32, 43.2), line(75.2, 28)],
      decorations: [],
      height: 103.2,
      tableHeaders: new Map(),
    };
    const [first] = paginate(galley, 100);
    // The document begins flush with the paper's content edge (the editor and
    // the HTML export zero the first child's margin; the office writers drop
    // the first leaf's gap), while the paragraph gap inside stays.
    expect(first.atoms.map(({ top }) => top)).toEqual([0, 43.2]);
  });

  it('keeps a quote-bar decoration over a table split across pages', () => {
    const galley: Galley = {
      atoms: [line(0, 10), row(10, 150)],
      decorations: [
        { kind: 'quote-bar', first: 0, last: 1, x: 0, width: 2, padTop: 0, padBottom: 0, color: '#000000', radius: 0 },
      ],
      height: 160,
      tableHeaders: new Map(),
    };
    const pages = paginate(galley, 100);
    expect(pages).toHaveLength(2);
    // The bar covers the head segment on page 0 (top 10 + height 90) and the
    // tail segment on page 1, instead of dropping the split table entirely.
    expect(pages[0].decorations.map(({ top, bottom }) => [top, bottom])).toEqual([[0, 100]]);
    expect(pages[1].decorations.map(({ top, bottom }) => [top, bottom])).toEqual([[0, 60]]);
  });
});

import type { Atom, Decoration, Galley, PlacedCell, TableAtom } from './galley';

/**
 * Cuts a galley into pages. Breaks happen between atoms; the margin above
 * the first atom on a page is dropped. Headings stay with what follows,
 * paragraphs keep at least two lines together at either side of a break,
 * table header rows repeat, and table rows taller than a page are split
 * between lines of their cells.
 */

export interface PlacedAtom {
  atom: Atom;
  /** Top on the page's content area, px. */
  top: number;
}

export interface DecorationPiece {
  decoration: Decoration;
  top: number;
  bottom: number;
}

export interface Page {
  atoms: PlacedAtom[];
  decorations: DecorationPiece[];
}

const EPSILON = 0.5;

function bottomOf(atom: Atom): number {
  return atom.y + atom.height + atom.insetAfter;
}

/**
 * The first atom after a keep-with-next chain (heading lines, then a table's
 * header rows): a heading stays with the first body row below its table header.
 */
function nextKeepTarget(atoms: Atom[], index: number): number {
  let next = index + 1;
  while (next < atoms.length && atoms[next].keepWithNext) next += 1;
  return Math.min(next, atoms.length - 1);
}

export function paginate(galley: Galley, pageHeight: number): Page[] {
  const pages: Page[] = [{ atoms: [], decorations: [] }];
  // Keyed by the galley atom a placement derives from: a split table places
  // copies of its original atom on several pages, and repeated header rows
  // place copies of the header atoms on continuation pages.
  const placements = new Map<Atom, { page: number; top: number; height: number }[]>();
  const originOf = new Map<Atom, Atom>();
  const origin = (atom: Atom): Atom => originOf.get(atom) ?? atom;
  const record = (atom: Atom, top: number) => {
    const key = origin(atom);
    const list = placements.get(key) ?? [];
    list.push({ page: pages.length - 1, top, height: atom.height });
    placements.set(key, list);
  };
  const atoms = galley.atoms.slice();
  // Every page starts at its first atom's content, its collapsed margin dropped:
  // the first page too, like the editor and the HTML export (`:first-child`).
  let offset = atoms[0] ? atoms[0].y - atoms[0].insetBefore : 0;

  const newPage = (atom: Atom) => {
    pages.push({ atoms: [], decorations: [] });
    offset = atom.y - atom.insetBefore;
  };
  const fits = (atom: Atom) => bottomOf(atom) - offset <= pageHeight + EPSILON;
  const place = (atom: Atom) => {
    const top = atom.y - offset;
    pages[pages.length - 1].atoms.push({ atom, top });
    record(atom, top);
  };

  for (let index = 0; index < atoms.length; index += 1) {
    const atom = atoms[index];
    const page = pages[pages.length - 1];
    const hasContent = page.atoms.length > 0;
    let breakBefore = hasContent && !fits(atom);

    if (!breakBefore && hasContent && atom.keepWithNext) {
      const target = atoms[nextKeepTarget(atoms, index)];
      // Keep a heading with the first line, row, image or graphic that follows it,
      // unless that is a table row too tall for a page, which is split here anyway.
      const splitsHere = target.kind === 'table' && target.height > pageHeight - repeatedHeaderHeight(galley, target);
      if (target !== atom && !splitsHere && !fits(target)) breakBefore = true;
    }
    if (!breakBefore && hasContent && atom.kind === 'line' && atom.paragraph.count >= 2) {
      const { index: line, count } = atom.paragraph;
      const next = atoms[index + 1];
      // Orphans: never leave only the first line of a paragraph at a page bottom.
      if (line === 0 && next?.kind === 'line' && !fits(next)) breakBefore = true;
      // Widows: never carry only the last line to the next page.
      if (line === count - 2 && line >= 2 && next?.kind === 'line' && !fits(next)) breakBefore = true;
    }

    if (atom.kind === 'table' && !fits(atom) && atom.height > pageHeight - repeatedHeaderHeight(galley, atom)) {
      // A row group taller than a page is split between the lines of its cells.
      let room = pageHeight - (atom.y - offset);
      if (hasContent && room < 60) {
        newPage(atom);
        offset -= placeHeaders(galley, atom, pages, offset, record);
        room = pageHeight - (atom.y - offset);
      }
      const split = splitTable(atom, room);
      if (split) {
        originOf.set(split[0], origin(atom));
        originOf.set(split[1], origin(atom));
        place(split[0]);
        atoms.splice(index + 1, 0, split[1]);
        continue;
      }
    }

    if (breakBefore) {
      newPage(atom);
      if (atom.kind === 'table' && !atom.header) offset -= placeHeaders(galley, atom, pages, offset, record);
    }
    place(atom);
  }

  galley.decorations.forEach((decoration) => {
    const byPage = new Map<number, { top: number; bottom: number }>();
    for (let index = decoration.first; index <= decoration.last; index += 1) {
      for (const placement of placements.get(galley.atoms[index]) ?? []) {
        const entry = byPage.get(placement.page) ?? { top: Infinity, bottom: -Infinity };
        entry.top = Math.min(entry.top, placement.top);
        entry.bottom = Math.max(entry.bottom, placement.top + placement.height);
        byPage.set(placement.page, entry);
      }
    }
    if (byPage.size === 0) return;
    const pageNumbers = [...byPage.keys()];
    const firstPage = Math.min(...pageNumbers);
    const lastPage = Math.max(...pageNumbers);
    byPage.forEach((entry, page) => {
      pages[page].decorations.push({
        decoration,
        top: entry.top - (page === firstPage ? decoration.padTop : 0),
        bottom: entry.bottom + (page === lastPage ? decoration.padBottom : 0),
      });
    });
  });

  return pages.filter((page, index) => index === 0 || page.atoms.length > 0);
}

function repeatedHeaderHeight(galley: Galley, atom: TableAtom): number {
  if (atom.header) return 0;
  return (galley.tableHeaders.get(atom.tableId) ?? []).reduce((sum, header) => sum + header.height, 0);
}

/** Repeats a table's header rows at the top of a continuation page; returns their height. */
function placeHeaders(
  galley: Galley,
  atom: TableAtom,
  pages: Page[],
  offset: number,
  record: (header: TableAtom, top: number) => void,
): number {
  const headers = galley.tableHeaders.get(atom.tableId);
  if (!headers?.length) return 0;
  const page = pages[pages.length - 1];
  let top = 0;
  headers.forEach((header) => {
    page.atoms.push({ atom: { ...header, y: offset + top }, top });
    record(header, top);
    top += header.height;
  });
  return top;
}

/** Splits a table row group so the first part is at most `available` px tall. */
function splitTable(atom: TableAtom, available: number): [TableAtom, TableAtom] | null {
  if (available <= 24) return null;
  // Cut where every cell can break between atoms.
  let cut = available;
  atom.cells.forEach((cell) => {
    if (cell.y >= cut || cell.y + cell.height <= cut) return;
    const local = cut - cell.y - cell.contentOffset;
    let best = 0;
    cell.galley.atoms.forEach((child) => {
      const bottom = child.y + child.height + child.insetAfter + 3.2;
      if (bottom <= local) best = Math.max(best, bottom);
    });
    const cellCut = cell.y + cell.contentOffset + best;
    if (cellCut > 24) cut = Math.min(cut, cellCut);
  });
  if (cut <= 24 || cut >= atom.height) return null;
  const head: PlacedCell[] = [];
  const tail: PlacedCell[] = [];
  atom.cells.forEach((cell) => {
    if (cell.y + cell.height <= cut) {
      head.push(cell);
      return;
    }
    if (cell.y >= cut) {
      tail.push({ ...cell, y: cell.y - cut });
      return;
    }
    head.push({ ...cell, height: cut - cell.y });
    tail.push({ ...cell, y: 0, height: cell.y + cell.height - cut, contentOffset: cell.contentOffset - (cut - cell.y) });
  });
  return [
    { ...atom, height: cut, cells: head, keepWithNext: false },
    {
      ...atom,
      y: atom.y + cut,
      height: atom.height - cut,
      cells: tail,
      header: false,
    },
  ];
}

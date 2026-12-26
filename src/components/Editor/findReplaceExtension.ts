import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { cycleMatchIndex, findMatchesInText } from '@/lib/findReplace';

export interface DocumentMatch {
  from: number;
  to: number;
}

interface SearchPluginState {
  query: string;
  caseSensitive: boolean;
  activeIndex: number;
  matches: DocumentMatch[];
  decorations: DecorationSet;
}

interface SearchMeta {
  query?: string;
  caseSensitive?: boolean;
  activeIndex?: number;
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    findReplace: {
      setSearchQuery: (query: string, caseSensitive?: boolean) => ReturnType;
      clearSearch: () => ReturnType;
      findNextMatch: () => ReturnType;
      findPreviousMatch: () => ReturnType;
      replaceCurrentMatch: (replacement: string) => ReturnType;
      replaceAllMatches: (replacement: string) => ReturnType;
    };
  }
}

export const searchPluginKey = new PluginKey<SearchPluginState>('lwrite-find-replace');
/** Counts navigations that should bring the active match into view. */
const revealPluginKey = new PluginKey<number>('lwrite-find-reveal');

/** Collects absolute document positions for every query match in textblocks. */
function findDocumentMatches(
  doc: ProseMirrorNode,
  query: string,
  caseSensitive: boolean,
): DocumentMatch[] {
  if (!query) return [];

  const matches: DocumentMatch[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;

    // Leaf placeholders keep string offsets aligned with document positions.
    const text = node.textBetween(0, node.content.size, undefined, '￼');
    for (const match of findMatchesInText(text, query, caseSensitive)) {
      matches.push({ from: pos + 1 + match.start, to: pos + 1 + match.end });
    }
    return false;
  });

  return matches;
}

function buildDecorations(
  doc: ProseMirrorNode,
  matches: DocumentMatch[],
  activeIndex: number,
): DecorationSet {
  if (!matches.length) return DecorationSet.empty;

  const decorations = matches.map((match, index) =>
    Decoration.inline(match.from, match.to, {
      class: index === activeIndex ? 'search-match search-match--active' : 'search-match',
    }),
  );

  return DecorationSet.create(doc, decorations);
}

function recomputeState(
  state: EditorState,
  query: string,
  caseSensitive: boolean,
  preferredIndex: number,
): SearchPluginState {
  const matches = findDocumentMatches(state.doc, query, caseSensitive);
  const activeIndex = matches.length ? cycleMatchIndex(preferredIndex, matches.length) : 0;

  return {
    query,
    caseSensitive,
    activeIndex,
    matches,
    decorations: buildDecorations(state.doc, matches, activeIndex),
  };
}

const emptySearchState: Omit<SearchPluginState, 'decorations'> & { decorations: DecorationSet } = {
  query: '',
  caseSensitive: false,
  activeIndex: 0,
  matches: [],
  decorations: DecorationSet.empty,
};

export function getSearchState(state: EditorState): SearchPluginState | undefined {
  return searchPluginKey.getState(state);
}

function selectMatch(tr: Transaction, match: DocumentMatch): Transaction {
  return tr
    .setSelection(TextSelection.create(tr.doc, match.from, match.to))
    .setMeta(revealPluginKey, true)
    .scrollIntoView();
}

// A match can be inside the window yet outside a narrower table scrollport.
function clippedByAncestor(match: HTMLElement, rect: DOMRect) {
  for (
    let parent = match.parentElement;
    parent && parent !== document.scrollingElement;
    parent = parent.parentElement
  ) {
    const wide = parent.scrollWidth > parent.clientWidth;
    const tall = parent.scrollHeight > parent.clientHeight;
    if (!wide && !tall) continue;
    const style = getComputedStyle(parent);
    const box = parent.getBoundingClientRect();
    const left = box.left + parent.clientLeft;
    const top = box.top + parent.clientTop;
    const outsideX = rect.left < left || rect.right > left + parent.clientWidth;
    const outsideY = rect.top < top || rect.bottom > top + parent.clientHeight;
    if (wide && style.overflowX !== 'visible' && outsideX) return true;
    if (tall && style.overflowY !== 'visible' && outsideY) return true;
  }
  return false;
}

/**
 * ProseMirror only scrolls to the selection while the DOM selection is inside
 * the editor; during find, focus stays in the find field. So the active match
 * is scrolled into view here, centered when it is hidden behind the sticky
 * header, the docked phone toolbar or the edge of the (keyboard-shortened)
 * viewport.
 */
export function revealActiveMatch(view: EditorView) {
  const match = view.dom.querySelector<HTMLElement>('.search-match--active');
  if (!match || typeof match.scrollIntoView !== 'function') return;
  const rect = match.getBoundingClientRect();
  const viewport = window.visualViewport;
  const offset = viewport?.offsetTop ?? 0;
  const header = document.querySelector('[data-scroll-inset="top"]');
  const visibleTop = () => Math.max(offset, header?.getBoundingClientRect().bottom ?? 0);
  const bottom = Math.min(
    offset + (viewport?.height ?? window.innerHeight),
    document.querySelector('[data-scroll-inset="bottom"]')?.getBoundingClientRect().top ?? Infinity,
  );
  const left = viewport?.offsetLeft ?? 0;
  const right = left + (viewport?.width ?? window.innerWidth);
  const verticallyVisible = rect.top >= visibleTop() + 8 && rect.bottom <= bottom - 8;
  const horizontallyVisible = rect.left >= left && rect.right <= right;
  if (verticallyVisible && horizontallyVisible && !clippedByAncestor(match, rect)) return;
  // Let the browser reveal nested scrollers (e.g. wide tables), then account
  // for the keyboard and dock, which scrollIntoView cannot see.
  match.scrollIntoView({ block: verticallyVisible ? 'nearest' : 'center', inline: 'nearest' });
  const centered = match.getBoundingClientRect();
  const top = visibleTop();
  if (centered.height && bottom > top && (centered.top < top + 8 || centered.bottom > bottom - 8)) {
    window.scrollBy(0, (centered.top + centered.bottom - top - bottom) / 2);
  }
}

export const FindReplace = Extension.create({
  name: 'findReplace',

  addProseMirrorPlugins() {
    return [
      new Plugin<SearchPluginState>({
        key: searchPluginKey,
        state: {
          init: () => ({ ...emptySearchState }),
          apply: (tr, previous, _oldState, newState) => {
            const meta = tr.getMeta(searchPluginKey) as SearchMeta | undefined;

            if (meta) {
              const query = meta.query ?? previous.query;
              const caseSensitive = meta.caseSensitive ?? previous.caseSensitive;
              const activeIndex = meta.activeIndex ?? previous.activeIndex;
              if (!query) return { ...emptySearchState };
              return recomputeState(newState, query, caseSensitive, activeIndex);
            }

            if (!previous.query) return previous;
            if (!tr.docChanged) return previous;

            return recomputeState(newState, previous.query, previous.caseSensitive, previous.activeIndex);
          },
        },
        props: {
          decorations(state) {
            return searchPluginKey.getState(state)?.decorations ?? DecorationSet.empty;
          },
        },
      }),
      new Plugin<number>({
        key: revealPluginKey,
        state: {
          init: () => 0,
          apply: (tr, count) => (tr.getMeta(revealPluginKey) ? count + 1 : count),
        },
        view: () => ({
          update(view, previous) {
            if (revealPluginKey.getState(view.state) !== revealPluginKey.getState(previous)) {
              revealActiveMatch(view);
            }
          },
        }),
      }),
    ];
  },

  addCommands() {
    return {
      setSearchQuery:
        (query, caseSensitive = false) =>
        ({ state, tr, dispatch }) => {
          if (dispatch) {
            tr.setMeta(searchPluginKey, { query, caseSensitive, activeIndex: 0 } satisfies SearchMeta);

            // Bring the first match into view right away; otherwise "next"
            // would skip it and the user could not navigate back to it
            // without cycling through every other match.
            if (query) {
              const [firstMatch] = findDocumentMatches(state.doc, query, caseSensitive);
              if (firstMatch) {
                selectMatch(tr, firstMatch);
              }
            }
          }
          return true;
        },

      clearSearch:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            tr.setMeta(searchPluginKey, { query: '' } satisfies SearchMeta);
          }
          return true;
        },

      findNextMatch:
        () =>
        ({ state, tr, dispatch }) => {
          const search = getSearchState(state);
          if (!search?.matches.length) return false;

          if (dispatch) {
            const nextIndex = cycleMatchIndex(search.activeIndex + 1, search.matches.length);
            tr.setMeta(searchPluginKey, { activeIndex: nextIndex } satisfies SearchMeta);
            selectMatch(tr, search.matches[nextIndex]);
          }
          return true;
        },

      findPreviousMatch:
        () =>
        ({ state, tr, dispatch }) => {
          const search = getSearchState(state);
          if (!search?.matches.length) return false;

          if (dispatch) {
            const previousIndex = cycleMatchIndex(search.activeIndex - 1, search.matches.length);
            tr.setMeta(searchPluginKey, { activeIndex: previousIndex } satisfies SearchMeta);
            selectMatch(tr, search.matches[previousIndex]);
          }
          return true;
        },

      replaceCurrentMatch:
        (replacement) =>
        ({ state, tr, dispatch }) => {
          const search = getSearchState(state);
          if (!search?.matches.length) return false;

          const match = search.matches[search.activeIndex];
          if (!match) return false;

          if (dispatch) {
            tr.insertText(replacement, match.from, match.to);
            // Continue with the first match after the replaced text: one that
            // still matches (fixing capitalization) would otherwise be
            // replaced again. Selecting it also brings it into view.
            const start = tr.mapping.map(match.from, -1);
            const end = tr.mapping.map(match.to);
            const next = findDocumentMatches(tr.doc, search.query, search.caseSensitive);
            let nextIndex = next.findIndex((candidate) => candidate.from >= end);
            if (nextIndex < 0) nextIndex = next.findIndex((candidate) => candidate.to <= start);
            nextIndex = Math.max(0, nextIndex);
            tr.setMeta(searchPluginKey, { activeIndex: nextIndex } satisfies SearchMeta);
            if (next[nextIndex]) selectMatch(tr, next[nextIndex]);
          }
          return true;
        },

      replaceAllMatches:
        (replacement) =>
        ({ state, tr, dispatch }) => {
          const search = getSearchState(state);
          if (!search?.matches.length) return false;

          if (dispatch) {
            // Replace from the end so earlier positions stay valid.
            [...search.matches]
              .sort((a, b) => b.from - a.from)
              .forEach((match) => tr.insertText(replacement, match.from, match.to));
            tr.setMeta(searchPluginKey, { activeIndex: 0 } satisfies SearchMeta);
          }
          return true;
        },
    };
  },
});

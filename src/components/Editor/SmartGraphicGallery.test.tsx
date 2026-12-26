import { Editor, EditorContent } from '@tiptap/react';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import type { ReactElement } from 'react';
import { LocaleProvider } from '@/components/locale-provider';
import { TooltipProvider } from '@/components/ui/tooltip';
import { useLocale } from '@/hooks/useLocale';
import { writeStoredLocale } from '@/lib/localePreference';
import { t } from '@/lib/translations';
import {
  GRAPHIC_PLACEHOLDER_KEYS,
  SMART_GRAPHIC_CATEGORIES,
  SMART_GRAPHIC_LAYOUTS,
  coerceGraphic,
  createStarterGraphic,
  findGraphicItemDepth,
  flattenGraphicItems,
  flattenGraphicLabels,
  getSmartGraphicLayout,
  insertGraphicItem,
  layoutsForCategory,
  removeGraphicItem,
  serializeSmartGraphic,
  switchGraphicLayout,
  updateItemLabel,
  updateGraphicTitle,
  type SmartGraphicModel,
} from '@/lib/smartGraphic';
import { createEditorExtensions } from './editorExtensions';
import { SmartGraphicGallery } from './SmartGraphicGallery';
import { SmartGraphicToolbar } from './SmartGraphicToolbar';
import { GRAPHIC_CATEGORY_KEYS, GRAPHIC_LAYOUT_HINT_KEYS, GRAPHIC_LAYOUT_KEYS } from './smartGraphicLabels';

function GermanLanguageSwitch() {
  const { setLocale } = useLocale();
  return <button onClick={() => void setLocale('de')}>Deutsch</button>;
}

async function typeMultiwordText(
  user: ReturnType<typeof userEvent.setup>,
  input: HTMLElement,
  readValue: () => string,
) {
  await user.clear(input);
  await user.type(input, 'Hello ');
  expect.soft(input).toHaveValue('Hello ');
  expect.soft(input).toHaveFocus();
  expect.soft(readValue()).toBe('Hello ');
  await user.type(input, 'world');
  expect(input).toHaveValue('Hello world');
  expect(input).toHaveFocus();
  expect(readValue()).toBe('Hello world');
}

function renderEditorWithToolbar(editor: Editor) {
  return renderWithProviders(
    <>
      <SmartGraphicToolbar editor={editor} />
      <EditorContent editor={editor} />
    </>,
  );
}

function renderWithProviders(ui: ReactElement) {
  return render(
    <LocaleProvider>
      <TooltipProvider>{ui}</TooltipProvider>
    </LocaleProvider>,
  );
}

function createTestEditor(content = '<p></p>') {
  return new Editor({
    extensions: createEditorExtensions(() => 'Start writing...'),
    content,
  });
}

function graphicFromEditor(editor: Editor): SmartGraphicModel {
  const json = editor.getJSON();
  const node = json.content?.find((item) => item.type === 'smartGraphic');
  return coerceGraphic(node?.attrs?.graphic);
}

describe('smart graphic insert and editing', () => {
  let editor: Editor;

  beforeEach(() => {
    writeStoredLocale('en');
  });

  afterEach(() => {
    cleanup();
    act(() => editor?.destroy());
  });

  it('browses all layouts by category and inserts one', async () => {
    const user = userEvent.setup();
    editor = createTestEditor();
    renderWithProviders(<SmartGraphicGallery editor={editor} />);

    await user.click(screen.getByRole('button', { name: 'Insert graphic' }));
    const dialog = screen.getByRole('dialog', { name: 'Insert graphic' });
    const tabs = within(dialog).getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent?.replace(/\d+$/, ''))).toEqual([
      'All',
      ...SMART_GRAPHIC_CATEGORIES.map((category) => t('en', GRAPHIC_CATEGORY_KEYS[category])),
    ]);
    // The default view groups every layout under its category.
    expect(within(dialog).getAllByTestId('graphic-preview')).toHaveLength(SMART_GRAPHIC_LAYOUTS.length);
    expect(within(dialog).getByRole('region', { name: 'Timeline' })).toBeInTheDocument();
    expect(within(dialog).getByText('Phases that hand off to each other')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Process' }));
    expect(within(dialog).getAllByTestId('graphic-preview')).toHaveLength(layoutsForCategory('process').length);
    await user.click(screen.getByRole('button', { name: 'Chevron Process' }));

    expect(editor.isActive('smartGraphic')).toBe(true);
    const inserted = graphicFromEditor(editor);
    expect(inserted.layoutId).toBe('process-chevron');

    const labeled = updateItemLabel(inserted, inserted.items[0].id, 'Launch');
    editor.commands.updateSmartGraphic(labeled);
    editor.commands.updateSmartGraphic(switchGraphicLayout(graphicFromEditor(editor), 'list-block'));
    expect(flattenGraphicLabels(graphicFromEditor(editor))).toContain('Launch');
  });

  it('searches layouts by name, purpose and category in the current language', async () => {
    const user = userEvent.setup();
    editor = createTestEditor();
    renderWithProviders(<SmartGraphicGallery editor={editor} />);
    await user.click(screen.getByRole('button', { name: 'Insert graphic' }));
    const search = screen.getByRole('searchbox', { name: 'Search layouts' });

    await user.click(screen.getByRole('tab', { name: 'Process' }));
    await user.type(search, 'timeline');
    expect(screen.getByRole('tab', { name: 'All' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getAllByTestId('graphic-preview')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Alternating Timeline' })).toBeInTheDocument();

    await user.clear(search);
    await user.type(search, 'sales funnel');
    expect(screen.getAllByRole('button', { name: 'Funnel' })).toHaveLength(1);
    expect(screen.getAllByTestId('graphic-preview')).toHaveLength(1);

    await user.clear(search);
    await user.type(search, 'zzz');
    const emptyState = screen.getByText('No layouts match “zzz”.').parentElement as HTMLElement;
    await user.click(within(emptyState).getByRole('button', { name: 'Clear search' }));
    expect(search).toHaveValue('');
    expect(search).toHaveFocus();
    expect(screen.getAllByTestId('graphic-preview')).toHaveLength(SMART_GRAPHIC_LAYOUTS.length);
  });

  it('searches German layout names after a language change', async () => {
    const user = userEvent.setup();
    editor = createTestEditor();
    renderWithProviders(<><GermanLanguageSwitch /><SmartGraphicGallery editor={editor} /></>);
    await user.click(screen.getByRole('button', { name: 'Deutsch' }));
    await user.click(screen.getByRole('button', { name: 'Grafik einfügen' }));
    await user.type(screen.getByRole('searchbox', { name: 'Layouts durchsuchen' }), 'trichter');
    await user.click(screen.getByRole('button', { name: 'Trichter' }));
    expect(graphicFromEditor(editor).layoutId).toBe('pyramid-funnel');
    expect(flattenGraphicLabels(graphicFromEditor(editor))[0]).toBe('Phase 1');
  });

  it('adds and removes nodes through the structured model', () => {
    editor = createTestEditor();
    editor.commands.insertSmartGraphic('list-block');
    const start = graphicFromEditor(editor);
    const withItem = insertGraphicItem(start, start.items[0].id).model;
    editor.commands.updateSmartGraphic(withItem);
    expect(graphicFromEditor(editor).items.length).toBeGreaterThan(start.items.length);

    const trimmed = removeGraphicItem(graphicFromEditor(editor), graphicFromEditor(editor).items[1].id);
    editor.commands.updateSmartGraphic(trimmed);
    expect(graphicFromEditor(editor).items.length).toBe(start.items.length);
  });

  it('loads stored graphic HTML and never revives the old smart diagram node', () => {
    const model = {
      version: 1 as const,
      layoutId: 'cycle-basic' as const,
      colorSet: 'blue' as const,
      style: 'filled' as const,
      title: 'Cycle',
      items: [
        { id: 'a1', label: 'One', children: [] },
        { id: 'b2', label: 'Two', children: [] },
        { id: 'c3', label: 'Three', children: [] },
      ],
    };
    editor = createTestEditor(
      `<div data-lwrite-graphic='${serializeSmartGraphic(model)}'><ul><li>One</li><li>Two</li><li>Three</li></ul></div>`,
    );

    expect(editor.schema.nodes.smartGraphic).toBeDefined();
    expect(editor.schema.nodes.smartDiagram).toBeUndefined();
    expect(editor.getHTML()).toContain('data-lwrite-graphic');
    expect(flattenGraphicLabels(graphicFromEditor(editor))).toEqual(['One', 'Two', 'Three']);
  });

  it('rebuilds a graphic from malformed JSON using the list fallback', () => {
    editor = createTestEditor(
      '<div data-lwrite-graphic="{not json}"><ul><li>Alpha</li><li>Beta</li></ul></div>',
    );
    expect(editor.isActive('smartGraphic') || editor.getJSON().content?.some((item) => item.type === 'smartGraphic')).toBe(
      true,
    );
    expect(flattenGraphicLabels(graphicFromEditor(editor))).toEqual(['Alpha', 'Beta']);
  });

  it('does not create a graphic from malformed JSON without usable content', () => {
    editor = createTestEditor('<div data-lwrite-graphic="{not json}"></div>');
    expect(editor.getJSON().content?.some((item) => item.type === 'smartGraphic')).toBeFalsy();
  });

  it('selects the newly inserted graphic even when another graphic follows', () => {
    editor = createTestEditor();
    editor.commands.insertSmartGraphic('list-block');
    editor.commands.insertContentAt(0, { type: 'paragraph' });
    editor.commands.setTextSelection(1);
    editor.commands.insertSmartGraphic('process-chevron');
    expect(editor.isActive('smartGraphic')).toBe(true);
    expect(coerceGraphic(editor.getAttributes('smartGraphic').graphic).layoutId).toBe('process-chevron');
  });

  it.each([
    ['at the start of a paragraph', 1, ['smartGraphic', 'paragraph']],
    ['inside a paragraph', 3, ['paragraph', 'smartGraphic', 'paragraph']],
    ['at the end of a paragraph', 5, ['paragraph', 'smartGraphic', 'paragraph']],
  ])('selects a graphic inserted %s', (_where, pos, blocks) => {
    editor = createTestEditor('<p>Text</p>');
    editor.commands.setTextSelection(pos);
    expect(editor.commands.insertSmartGraphic('process-chevron')).toBe(true);
    expect(editor.state.doc.content.content.map((node) => node.type.name)).toEqual(blocks);
    expect(editor.isActive('smartGraphic')).toBe(true);
    expect(coerceGraphic(editor.getAttributes('smartGraphic').graphic).layoutId).toBe('process-chevron');
  });

  it('includes graphic labels in document text', () => {
    editor = createTestEditor();
    editor.commands.insertSmartGraphic('list-block');
    const labeled = updateItemLabel(graphicFromEditor(editor), graphicFromEditor(editor).items[0].id, 'Counted');
    editor.commands.updateSmartGraphic(updateGraphicTitle(labeled, 'Title'));
    expect(editor.getText()).toContain('Counted');
    expect(editor.getText()).toContain('Title');
  });

  it('selects an item without changing document history or mutating a can() check', () => {
    editor = createTestEditor();
    editor.commands.insertSmartGraphic('list-block');
    const id = graphicFromEditor(editor).items[0].id;
    const content = editor.getHTML();
    expect(editor.can().selectSmartGraphicItem(id)).toBe(true);
    expect(editor.storage.smartGraphic.activeItemId).toBeNull();
    editor.commands.selectSmartGraphicItem(id);
    expect(editor.storage.smartGraphic.activeItemId).toBe(id);
    expect(editor.getHTML()).toBe(content);
    editor.commands.undo();
    expect(editor.getJSON().content?.some((node) => node.type === 'smartGraphic')).toBe(false);
  });

  it('updates the localized placeholder without document changes or an extra undo step', () => {
    editor = createTestEditor();
    expect(editor.view.dom.querySelector('[data-placeholder]')?.getAttribute('data-placeholder'))
      .toBe('Start writing...');
    editor.commands.setEditorPlaceholder('Beginne zu schreiben…');
    expect(editor.view.dom.querySelector('[data-placeholder]')?.getAttribute('data-placeholder'))
      .toBe('Beginne zu schreiben…');
    expect(editor.can().undo()).toBe(false);
    editor.commands.insertContent('A draft');
    editor.commands.setEditorPlaceholder('Commencez à écrire…');
    expect(editor.getText()).toBe('A draft');
    editor.commands.undo();
    expect(editor.isEmpty).toBe(true);
    expect(editor.view.dom.querySelector('[data-placeholder]')?.getAttribute('data-placeholder'))
      .toBe('Commencez à écrire…');
  });

  it.each(SMART_GRAPHIC_LAYOUTS.map((layout) => [layout.id, layout] as const))(
    'types a multiword label and title into %s through the node view',
    async (layoutId, layout) => {
      const user = userEvent.setup();
      editor = createTestEditor();
      renderEditorWithToolbar(editor);

      await user.click(screen.getByRole('button', { name: 'Insert graphic' }));
      await user.click(screen.getByRole('tab', { name: t('en', GRAPHIC_CATEGORY_KEYS[layout.category]) }));
      await user.click(screen.getByRole('button', { name: t('en', GRAPHIC_LAYOUT_KEYS[layoutId]) }));
      expect(editor.isActive('smartGraphic')).toBe(true);
      const inserted = graphicFromEditor(editor);
      expect(inserted.layoutId).toBe(layoutId);

      const canvas = document.querySelector('.lwrite-graphic-canvas[data-compact="false"]');
      expect(canvas).toBeTruthy();
      const shapeInputs = Array.from(canvas?.querySelectorAll('textarea') ?? []);
      expect(shapeInputs.length).toBeGreaterThan(0);
      await typeMultiwordText(user, shapeInputs[0]!, () => graphicFromEditor(editor).items[0].label);

      await user.click(screen.getByRole('button', { name: 'Text pane' }));
      const pane = screen.getByRole('dialog', { name: 'Text pane' });
      const paneTitle = within(pane).getByRole('textbox', { name: 'Title' });
      await typeMultiwordText(user, paneTitle, () => graphicFromEditor(editor).title);
      await typeMultiwordText(user, within(pane).getByRole('textbox', { name: 'Hello world' }), () => graphicFromEditor(editor).items[0].label);
      expect(shapeInputs[0]).toHaveValue('Hello world');

      if (layout.supportsHierarchy) {
        // The pane lists the title, then every node in outline order.
        const treeInputs = within(pane).getAllByRole('textbox');
        const nodes = flattenGraphicItems(graphicFromEditor(editor).items);
        expect(treeInputs).toHaveLength(nodes.length + 1);
        // Timelines start flat; their details are added later.
        const nestedIndex = nodes.findIndex((item) => findGraphicItemDepth(graphicFromEditor(editor).items, item.id) === 2);
        if (nestedIndex >= 0) {
          const nestedId = nodes[nestedIndex].id;
          const readNested = () =>
            flattenGraphicItems(graphicFromEditor(editor).items).find((item) => item.id === nestedId)?.label ?? '';
          await typeMultiwordText(user, treeInputs[nestedIndex + 1]!, readNested);
          expect(readNested()).toBe('Hello world');
        }
      }
    },
    20000,
  );

  it.each(SMART_GRAPHIC_LAYOUTS.map((layout) => [layout.id] as const))(
    'localizes the preview and inserted labels for %s after a language change',
    async (layoutId) => {
      const user = userEvent.setup();
      editor = createTestEditor();
      renderWithProviders(<><GermanLanguageSwitch /><SmartGraphicToolbar editor={editor} /></>);
      await user.click(screen.getByRole('button', { name: 'Deutsch' }));
      await user.click(screen.getByRole('button', { name: t('de', 'toolbarInsertGraphic') }));
      const layout = getSmartGraphicLayout(layoutId);
      await user.click(screen.getByRole('tab', { name: t('de', GRAPHIC_CATEGORY_KEYS[layout.category]) }));
      const choice = screen.getByRole('button', { name: t('de', GRAPHIC_LAYOUT_KEYS[layoutId]) });
      const expected = flattenGraphicLabels(createStarterGraphic(layoutId, 'de'));
      expect(within(choice).getByText(expected[0])).toBeInTheDocument();
      expect(within(choice).getByText(t('de', GRAPHIC_LAYOUT_HINT_KEYS[layoutId]))).toBeInTheDocument();
      await user.click(choice);
      const inserted = graphicFromEditor(editor);
      expect(inserted.layoutId).toBe(layoutId);
      expect(flattenGraphicLabels(inserted)).toEqual(expected);
      const word = t('de', GRAPHIC_PLACEHOLDER_KEYS[layout.placeholderKind]);
      if (layout.maxItems > layout.starterCount) {
        // Without a selection, a new item is appended at the top level.
        await user.click(screen.getByRole('button', { name: t('de', 'graphicAddItem') }));
        const next = layout.childPlaceholderKind ? inserted.items.length + 1 : layout.starterCount + 1;
        expect(flattenGraphicLabels(graphicFromEditor(editor))).toContain(`${word} ${next}`);
      } else {
        expect(screen.getByRole('button', { name: t('de', 'graphicAddItem') })).toHaveAttribute('aria-disabled', 'true');
      }
    },
  );
});

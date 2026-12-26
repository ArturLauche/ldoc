import { Editor } from '@tiptap/core';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, afterEach } from 'vitest';
import type { ReactElement } from 'react';
import { LocaleProvider } from '@/components/locale-provider';
import { TooltipProvider } from '@/components/ui/tooltip';
import { createEditorExtensions } from './editorExtensions';
import { TableGridPicker } from './TableGridPicker';
import { TableToolbar } from './TableToolbar';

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

describe('table insert and tools', () => {
  let editor: Editor;

  afterEach(() => {
    editor?.destroy();
  });

  it('inserts a table from the visual grid picker', async () => {
    const user = userEvent.setup();
    editor = createTestEditor();
    renderWithProviders(<TableGridPicker editor={editor} />);

    await user.click(screen.getByRole('button', { name: 'Insert table' }));
    // The caption names the same default size as the Rows/Columns fields.
    expect(screen.getByTestId('table-picker-caption')).toHaveTextContent('3 × 3 table');
    expect(screen.getByLabelText('Rows')).toHaveValue(3);
    await user.hover(screen.getByTestId('table-picker-cell-3-4'));
    expect(screen.getByTestId('table-picker-caption')).toHaveTextContent('3 × 4 table');
    expect(screen.getByRole('grid')).toHaveAttribute(
      'aria-activedescendant',
      screen.getByTestId('table-picker-cell-3-4').id,
    );
    await user.click(screen.getByTestId('table-picker-cell-3-4'));

    const html = editor.getHTML();
    expect(html).toContain('<table');
    expect(html.match(/<tr/g)?.length).toBe(3);
    expect(html).toContain('<th');
  });

  it('inserts from the grid with arrow keys', async () => {
    const user = userEvent.setup();
    editor = createTestEditor();
    renderWithProviders(<TableGridPicker editor={editor} />);

    await user.click(screen.getByRole('button', { name: 'Insert table' }));
    const grid = screen.getByRole('grid');
    grid.focus();
    expect(grid).toHaveAttribute('aria-activedescendant', screen.getByTestId('table-picker-cell-3-3').id);

    await user.keyboard('{ArrowUp}');
    expect(grid).toHaveAttribute('aria-activedescendant', screen.getByTestId('table-picker-cell-2-3').id);
    expect(screen.getByTestId('table-picker-caption')).toHaveTextContent('2 × 3 table');

    expect(screen.getByLabelText('Rows')).toHaveValue(2);
    expect(screen.getByLabelText('Columns')).toHaveValue(3);
    grid.style.direction = 'rtl';
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByLabelText('Columns')).toHaveValue(4);
    await user.keyboard('{ArrowRight}');
    await user.keyboard('{Enter}');
    expect(editor.getHTML().match(/<tr/g)?.length).toBe(2);
    expect(editor.getHTML().match(/<th/g)?.length).toBe(3);
  });

  it('resets the grid selection when reopened after dismissal', async () => {
    const user = userEvent.setup();
    editor = createTestEditor();
    renderWithProviders(<TableGridPicker editor={editor} />);
    await user.click(screen.getByRole('button', { name: 'Insert table' }));
    screen.getByRole('grid').focus();
    await user.keyboard('{ArrowRight}{ArrowDown}{Escape}');
    await user.click(screen.getByRole('button', { name: 'Insert table' }));
    expect(screen.getByTestId('table-picker-caption')).toHaveTextContent('3 × 3 table');
    expect(screen.getByRole('grid')).toHaveAttribute(
      'aria-activedescendant', screen.getByTestId('table-picker-cell-3-3').id,
    );
  });

  it.each([
    [2, 3],
    // The picker opens on 3 × 3, which must still need a confirming tap.
    [3, 3],
  ])('previews %i × %i on the first tap and inserts on a confirming tap', async (rows, cols) => {
    const user = userEvent.setup();
    editor = createTestEditor();
    renderWithProviders(<TableGridPicker editor={editor} />);

    await user.click(screen.getByRole('button', { name: 'Insert table' }));
    const cell = screen.getByTestId(`table-picker-cell-${rows}-${cols}`);
    const tap = () => {
      fireEvent.pointerDown(cell, { pointerType: 'touch' });
      // Browsers emulate hover and focus for a tap before the click.
      fireEvent.mouseMove(screen.getByRole('grid'), { clientX: 200, clientY: 200 });
      fireEvent.mouseEnter(cell);
      fireEvent.focus(cell);
      fireEvent.click(cell);
    };

    tap();
    expect(editor.getHTML()).not.toContain('<table');
    expect(screen.getByTestId('table-picker-caption')).toHaveTextContent(
      `${rows} × ${cols} table`,
    );
    expect(screen.getByLabelText('Rows')).toHaveValue(rows);
    expect(screen.getByLabelText('Columns')).toHaveValue(cols);

    tap();
    expect(editor.getHTML().match(/<tr/g)?.length).toBe(rows);
    expect(editor.getHTML().match(/<th/g)?.length).toBe(cols);
  });

  it('inserts a rounded custom size and ignores empty custom fields', async () => {
    const user = userEvent.setup();
    editor = createTestEditor();
    renderWithProviders(<TableGridPicker editor={editor} />);

    await user.click(screen.getByRole('button', { name: 'Insert table' }));
    const rowInput = screen.getByLabelText('Rows');
    const colInput = screen.getByLabelText('Columns');
    await user.clear(rowInput);
    await user.type(rowInput, '2.7');
    await user.clear(colInput);
    await user.type(colInput, '1e1');
    expect(screen.getByTestId('table-picker-caption')).toHaveTextContent('3 × 10 table');
    await user.click(screen.getByRole('button', { name: 'Insert custom size' }));

    expect(editor.getHTML().match(/<tr/g)?.length).toBe(3);
    expect(editor.getHTML().match(/<th/g)?.length).toBe(10);

    await user.click(screen.getByRole('button', { name: 'Insert table' }));
    await user.clear(screen.getByLabelText('Rows'));
    expect(screen.getByRole('button', { name: 'Insert custom size' })).toBeDisabled();
  });

  it('disables merge when a single cell is selected and supports row actions', () => {
    editor = createTestEditor();
    editor.commands.insertTable({ rows: 2, cols: 2, withHeaderRow: false });

    expect(editor.can().addRowAfter()).toBe(true);
    expect(editor.can().mergeCells()).toBe(false);

    editor.commands.addRowAfter();
    expect(editor.getHTML().match(/<tr/g)?.length).toBe(3);

    editor.commands.setCellAttribute('backgroundColor', '#FEF08A');
    expect(editor.getHTML()).toContain('background-color');

    renderWithProviders(<TableToolbar editor={editor} />);
    expect(screen.getByRole('button', { name: 'Table' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cell fill' })).toBeInTheDocument();
  });

  it('keeps cell text readable on imported named and hsl fills', () => {
    editor = createTestEditor(
      '<table><tbody><tr><td style="background-color: yellow">Light</td><td style="background-color: navy">Dark</td><td style="background-color: hsl(0, 0%, 10%)">Hsl</td></tr></tbody></table>',
    );

    const html = editor.getHTML();
    expect(html).toContain('background-color: yellow; color: rgb(15, 23, 42)');
    expect(html).toContain('background-color: navy; color: rgb(248, 250, 252)');
    expect(html).toContain('background-color: rgb(26, 26, 26); color: rgb(248, 250, 252)');
  });

  it('offers labeled contextual tools without the insert picker for touch layouts', () => {
    editor = createTestEditor();
    editor.commands.insertTable({ rows: 2, cols: 2, withHeaderRow: false });
    renderWithProviders(<TableToolbar editor={editor} showInsert={false} showLabels />);
    expect(screen.queryByRole('button', { name: 'Insert table' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Table' })).toHaveTextContent('Table');
    expect(screen.getByRole('button', { name: 'Cell fill' })).toHaveTextContent('Cell fill');
  });

  it('shows whether the header row and column are on', async () => {
    const user = userEvent.setup();
    editor = createTestEditor();
    editor.commands.insertTable({ rows: 2, cols: 2, withHeaderRow: true });
    renderWithProviders(<TableToolbar editor={editor} showInsert={false} />);
    await user.click(screen.getByRole('button', { name: 'Table' }));
    expect(await screen.findByRole('menuitemcheckbox', { name: 'Header row' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(screen.getByRole('menuitemcheckbox', { name: 'Header column' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
  });

  it('keeps imported tables editable in the schema', () => {
    editor = createTestEditor('<table><tr><th>Head</th></tr><tr><td>Cell</td></tr></table>');
    expect(editor.getHTML()).toContain('Head');
    expect(editor.getHTML()).toContain('Cell');
    expect(editor.can().addColumnAfter()).toBe(true);
  });
});

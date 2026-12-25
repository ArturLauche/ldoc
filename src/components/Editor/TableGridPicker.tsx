import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { Editor } from '@tiptap/react';
import { Table } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Separator } from '@/components/ui/separator';
import { formatMessage } from '@/lib/translations';
import { useLocale } from '@/hooks/useLocale';
import { cn } from '@/lib/utils';
import { ToolbarButton, ToolTile } from './toolbarControls';

export const TABLE_PICKER_MAX = 10;
/** Size the picker starts at, in the grid and the size fields. */
const DEFAULT_SIZE = 3;
export const TABLE_CUSTOM_MAX = 20;
export const TABLE_PICKER_CELL_PX = 16;
export const TABLE_PICKER_HIT_PX = 24;

export interface TableInsertSpec {
  rows: number;
  cols: number;
  withHeaderRow: boolean;
}

interface TableGridPickerProps {
  editor: Editor;
  /** `tile`: labeled trigger for the phone insert panel. */
  variant?: 'icon' | 'tile';
  /** Runs once a table is inserted and focus is back in the document. */
  onComplete?: () => void;
}

function clampSize(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(TABLE_CUSTOM_MAX, Math.max(1, Math.round(value)));
}

function parseCustomSize(value: string): number | null {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return clampSize(parsed);
}

function pickerCellId(gridId: string, row: number, col: number): string {
  return `${gridId}-cell-${row}-${col}`;
}

export function TableGridPicker({ editor, variant = 'icon', onComplete }: TableGridPickerProps) {
  const { t } = useLocale();
  const gridId = useId();
  const gridRef = useRef<HTMLDivElement>(null);
  // Touch has no hover preview: the first tap picks a size, a second tap on
  // the same cell (or the Insert button) creates the table.
  const touchPointerRef = useRef(false);
  const previewedRef = useRef(false);
  // After inserting, writing continues in the document instead of the trigger.
  const insertedRef = useRef(false);
  const [open, setOpen] = useState(false);
  const [withHeaderRow, setWithHeaderRow] = useState(true);
  const [customRows, setCustomRows] = useState(String(DEFAULT_SIZE));
  const [customCols, setCustomCols] = useState(String(DEFAULT_SIZE));

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => {
      gridRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  const insertTable = useCallback(
    (spec: TableInsertSpec) => {
      const rows = clampSize(spec.rows);
      const cols = clampSize(spec.cols);
      editor.chain().focus().insertTable({ rows, cols, withHeaderRow: spec.withHeaderRow }).run();
      insertedRef.current = true;
      setOpen(false);
    },
    [editor],
  );

  const previewSize = (rows: number, cols: number) => {
    setCustomRows(String(Math.max(1, Math.min(TABLE_PICKER_MAX, rows))));
    setCustomCols(String(Math.max(1, Math.min(TABLE_PICKER_MAX, cols))));
  };

  const customRowCount = parseCustomSize(customRows);
  const customColCount = parseCustomSize(customCols);
  const canInsertCustom = customRowCount !== null && customColCount !== null;
  // One size for the grid, caption and Insert action, including after keyboard
  // navigation. Only the visual grid is limited to ten rows and columns.
  const hoverRows = Math.min(customRowCount ?? 1, TABLE_PICKER_MAX);
  const hoverCols = Math.min(customColCount ?? 1, TABLE_PICKER_MAX);
  const sizeLabel = canInsertCustom
    ? formatMessage(t('tablePickerCaption'), { rows: customRowCount, cols: customColCount })
    : t('toolbarInsertTable');
  const insertCustom = () => {
    if (customRowCount === null || customColCount === null) return;
    insertTable({ rows: customRowCount, cols: customColCount, withHeaderRow });
  };
  const activeCellId = pickerCellId(gridId, hoverRows, hoverCols);
  const gridPx = TABLE_PICKER_MAX * TABLE_PICKER_HIT_PX;

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (nextOpen) {
          previewedRef.current = false;
          touchPointerRef.current = false;
          previewSize(DEFAULT_SIZE, DEFAULT_SIZE);
        }
        setOpen(nextOpen);
      }}
    >
      {variant === 'tile' ? (
        <PopoverTrigger asChild>
          <ToolTile
            icon={<Table />}
            label={t('insertTableShort')}
            aria-label={t('toolbarInsertTable')}
            aria-haspopup="dialog"
          />
        </PopoverTrigger>
      ) : (
        <PopoverTrigger asChild>
          <ToolbarButton label={t('toolbarInsertTable')} aria-haspopup="dialog">
            <Table />
          </ToolbarButton>
        </PopoverTrigger>
      )}
      <PopoverContent
        aria-label={t('toolbarInsertTable')}
        align="start"
        className="w-auto max-w-[min(22rem,calc(100vw-1.5rem))] p-3"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => {
          if (!insertedRef.current) return;
          insertedRef.current = false;
          event.preventDefault();
          if (editor.isDestroyed) return;
          editor.commands.focus();
          onComplete?.();
        }}
      >
        <div className="flex flex-col gap-2">
          <div
            ref={gridRef}
            role="grid"
            id={gridId}
            tabIndex={0}
            aria-label={sizeLabel}
            aria-activedescendant={activeCellId}
            className="touch-manipulation rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            style={{
              width: gridPx,
              display: 'grid',
              gridTemplateColumns: `repeat(${TABLE_PICKER_MAX}, ${TABLE_PICKER_HIT_PX}px)`,
            }}
            onPointerDown={(event) => {
              touchPointerRef.current = event.pointerType !== 'mouse';
            }}
            onPointerMove={(event) => {
              if (event.pointerType === 'mouse') touchPointerRef.current = false;
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
                event.preventDefault();
                const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
                const increase = (event.key === 'ArrowRight') !== rtl;
                previewSize(hoverRows, hoverCols + (increase ? 1 : -1));
              } else if (event.key === 'ArrowDown') {
                event.preventDefault();
                previewSize(hoverRows + 1, hoverCols);
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                previewSize(hoverRows - 1, hoverCols);
              } else if (event.key === 'Enter') {
                event.preventDefault();
                insertCustom();
              }
            }}
          >
            {Array.from({ length: TABLE_PICKER_MAX }, (_, rowIndex) => (
              <div key={rowIndex} role="row" className="contents">
                {Array.from({ length: TABLE_PICKER_MAX }, (_, colIndex) => {
                  const row = rowIndex + 1;
                  const col = colIndex + 1;
                  const active = row <= hoverRows && col <= hoverCols;
                  const isActiveDescendant = row === hoverRows && col === hoverCols;
                  return (
                    <button
                      key={`${row}-${col}`}
                      id={pickerCellId(gridId, row, col)}
                      type="button"
                      role="gridcell"
                      tabIndex={-1}
                      data-testid={`table-picker-cell-${row}-${col}`}
                      aria-label={formatMessage(t('tablePickerSize'), { rows: row, cols: col })}
                      aria-selected={active}
                      className="flex items-center justify-center p-0"
                      style={{ width: TABLE_PICKER_HIT_PX, height: TABLE_PICKER_HIT_PX }}
                      onMouseEnter={() => {
                        if (!touchPointerRef.current) previewSize(row, col);
                      }}
                      onFocus={() => {
                        if (!touchPointerRef.current) previewSize(row, col);
                      }}
                      onClick={() => {
                        const confirmTap =
                          previewedRef.current && row === hoverRows && col === hoverCols;
                        if (touchPointerRef.current && !confirmTap) {
                          previewedRef.current = true;
                          previewSize(row, col);
                          return;
                        }
                        insertTable({ rows: row, cols: col, withHeaderRow });
                      }}
                    >
                      <span
                        aria-hidden="true"
                        className={cn(
                          'pointer-events-none rounded-[1px] border transition-colors duration-75',
                          isActiveDescendant && 'ring-1 ring-selected ring-offset-0',
                          active ? 'border-selected bg-selected/20' : 'border-input bg-card',
                        )}
                        style={{ width: TABLE_PICKER_CELL_PX, height: TABLE_PICKER_CELL_PX }}
                      />
                    </button>
                  );
                })}
              </div>
            ))}
          </div>
          <p
            data-testid="table-picker-caption"
            className="text-center text-xs tabular-nums text-muted-foreground"
          >
            {sizeLabel}
          </p>
          <Separator />
          <label className="flex min-h-8 items-center gap-2 text-sm text-foreground pointer-coarse:min-h-10">
            <input
              type="checkbox"
              checked={withHeaderRow}
              onChange={(event) => setWithHeaderRow(event.target.checked)}
              className="size-4 accent-primary pointer-coarse:size-5"
            />
            {t('tableHeaderRow')}
          </label>
          <form
            className="flex flex-wrap items-end gap-2"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              insertCustom();
            }}
          >
            <div className="min-w-0">
              <Label htmlFor={`${gridId}-rows`} className="text-xs font-normal text-muted-foreground">
                {t('tableCustomRows')}
              </Label>
              <Input
                id={`${gridId}-rows`}
                type="number"
                min={1}
                max={TABLE_CUSTOM_MAX}
                value={customRows}
                onChange={(event) => setCustomRows(event.target.value)}
                inputMode="numeric"
                className="mt-1.5 h-8 w-14 px-1.5 text-center tabular-nums pointer-coarse:h-10 pointer-coarse:w-16"
              />
            </div>
            <span
              className="mb-2 text-sm text-muted-foreground pointer-coarse:mb-3"
              aria-hidden="true"
            >
              ×
            </span>
            <div className="min-w-0">
              <Label htmlFor={`${gridId}-cols`} className="text-xs font-normal text-muted-foreground">
                {t('tableCustomCols')}
              </Label>
              <Input
                id={`${gridId}-cols`}
                type="number"
                min={1}
                max={TABLE_CUSTOM_MAX}
                value={customCols}
                onChange={(event) => setCustomCols(event.target.value)}
                inputMode="numeric"
                className="mt-1.5 h-8 w-14 px-1.5 text-center tabular-nums pointer-coarse:h-10 pointer-coarse:w-16"
              />
            </div>
            <Button
              size="sm"
              className="ms-auto shrink-0 pointer-coarse:h-10 pointer-coarse:px-4"
              disabled={!canInsertCustom}
              aria-label={t('tableInsertCustom')}
              type="submit"
            >
              {t('tableInsertAction')}
            </Button>
          </form>
        </div>
      </PopoverContent>
    </Popover>
  );
}

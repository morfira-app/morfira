import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { usePageContext } from '../../page-context/use-page-context.js';
import { useResolvedTemplate } from '../../page-context/use-element-value.js';
import { useAuthStore } from '../../../stores/auth-store.js';
import { ansichtKopf } from '../../../stores/ansicht-store.js';
import { runElementServerAction } from '../element-action.js';
import type { ElementProps } from '../registry.js';
import {
  buildSheet,
  setCell as modelSetCell,
  addRow,
  addColumn,
  removeRow,
  removeColumn,
  renameSheet,
  withCells,
  sheetToRows,
  sheetToCsv,
  setColumnWidth,
  findCell,
  replaceAllCells,
  setComment,
  columnLetter,
  type SheetState,
  type SpreadsheetColumn,
} from './spreadsheet-model.js';
import { api } from '../../../lib/api-client.js';
import {
  AI_FILL_MAX_ROWS,
  buildAiFillUserPrompt,
  fitAiFillRows,
  parseAiFillReply,
} from './ai-fill.js';
import { aiErrorText } from '../ai-budget.js';
import { applyPaste, fillRange, parseClipboard, serializeRange } from './clipboard.js';
import { computeSheet, isFormula, type ComputedSheet } from './formula.js';
import {
  conditionalTone,
  formatCellDisplay,
  setColumnFormat,
  setRangeStyle,
  styleAt,
  styleClasses,
  styleKey,
  toneClasses,
  validateCell,
  type CellStyle,
  type CellTone,
  type ColumnFormat,
  type ConditionalFormat,
} from './sheet-format.js';
import {
  moveCursor,
  normalizeRange,
  rangeFromPositions,
  singleCellRange,
  isInRange,
  type CellPos,
  type CellRange,
  type NavKey,
} from './selection.js';
import { useAkzent } from '../akzent.js';

interface SheetConfig {
  name?: string;
  columns?: SpreadsheetColumn[];
  rows?: Record<string, unknown>[];
}

interface SpreadsheetConfig {
  title?: string;
  /** Dimensions of the empty grid if there are no data/columns. */
  rows?: number;
  cols?: number;
  editable?: boolean;
  allowAddRows?: boolean;
  allowAddCols?: boolean;
  allowAddSheets?: boolean;
  showRowNumbers?: boolean;
  /** Header row: field names (`fields`) or spreadsheet letters (`letters`). */
  columnHeaders?: 'fields' | 'letters';
  /** Formula evaluation (`=SUM(A1:B5)` …, ADR 0049); default on. */
  enableFormulas?: boolean;
  /** Conditional formatting (ADR 0050): the first matching rule colors the cell. */
  conditionalFormats?: ConditionalFormat[];
  /** Show the format/style toolbar (ADR 0050); default on if editable. */
  showFormatToolbar?: boolean;
  /** Show import (CSV/JSON/XLSX) and export (CSV) buttons (ADR 0051); default on. */
  allowImportExport?: boolean;
  /** Freeze the first data column on horizontal scrolling (ADR 0052). */
  freezeFirstColumn?: boolean;
  /** Offer “Spalte mit KI füllen” (fill column with AI) (ADR 0053) — default off (AI costs are a builder decision). */
  enableAiFill?: boolean;
  /** Column definition for a single sheet (alternative to `sheets`). */
  columns?: SpreadsheetColumn[];
  /** Predefined, named sheets. */
  sheets?: SheetConfig[];
  /** Optional save action (run_action); receives the sheet data as a param. */
  saveActionId?: number;
  /** Param key of the serialized sheet data (default `spreadsheet_data`). */
  saveDataParam?: string;
}

const PRINTABLE = /^[\p{L}\p{N}\p{P}\p{S} ]$/u;

/**
 * `spreadsheet` element — an editable cell grid with range selection, Excel-compatible
 * copy/paste, fill handle, keyboard navigation, row/column management and multiple
 * sheets. Deliberately built natively with Tailwind only (ADR 0005: no third-party grid library).
 * The current state is provided as the element value (`ctx.register`); optionally a configured
 * action persists it (RBAC/audit server-side, ADR 0013).
 */
export default function SpreadsheetElement({ element, appId, pageId }: ElementProps) {
  const config = element.config as unknown as SpreadsheetConfig;
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const ctx = usePageContext();
  const navigate = useNavigate();
  const refName = element.ref_name;
  const editable = config.editable !== false;
  const title = useResolvedTemplate(config.title ?? '');

  const initialData = useMemo(
    () => (element.initialData ?? []) as Record<string, unknown>[],
    [element.initialData]
  );

  // --- Build sheets (config.sheets → single sheet from data source/config) -----
  const [sheets, setSheets] = useState<SheetState[]>(() => {
    if (config.sheets && config.sheets.length > 0) {
      return config.sheets.map((s, i) =>
        buildSheet({
          name: s.name ?? `${t('spreadsheet.sheet')} ${i + 1}`,
          ...(s.rows ? { rows: s.rows } : {}),
          ...(s.columns ? { columns: s.columns } : {}),
          blankRows: config.rows ?? 20,
          blankCols: config.cols ?? 8,
        })
      );
    }
    return sheetsFromData(initialData);
  });

  /**
   * The sheet built from the data source follows the data until someone edits it (README
   * limitation, fixed 2026-12: the data was taken over only on first display, so a sheet showed
   * the state before a filter, a reload or a save elsewhere). “Untouched” is the very array built
   * from the data — every edit replaces it, and from then on the local state wins.
   */
  function sheetsFromData(rows: Record<string, unknown>[]): SheetState[] {
    return [
      buildSheet({
        name: t('spreadsheet.sheet') + ' 1',
        ...(rows.length > 0 ? { rows } : {}),
        ...(config.columns ? { columns: config.columns } : {}),
        blankRows: config.rows ?? 20,
        blankCols: config.cols ?? 8,
      }),
    ];
  }
  const builtFromData = useRef<SheetState[] | null>(sheets);
  const dataKey = useMemo(() => JSON.stringify(initialData), [initialData]);
  const firstDataKey = useRef(dataKey);
  useEffect(() => {
    if (config.sheets && config.sheets.length > 0) return;
    if (dataKey === firstDataKey.current) return;
    firstDataKey.current = dataKey;
    setSheets((current) => {
      if (current !== builtFromData.current) return current; // edited: keep the local state
      const next = sheetsFromData(initialData);
      builtFromData.current = next;
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- follows the data only (dataKey)
  }, [dataKey]);

  const [active, setActive] = useState(0);
  const sheet = sheets[active] ?? sheets[0]!;
  const maxRow = sheet.cells.length - 1;
  const maxCol = sheet.columns.length - 1;

  const [selection, setSelection] = useState<CellRange>(() => singleCellRange({ row: 0, col: 0 }));
  const [cursor, setCursor] = useState<CellPos>({ row: 0, col: 0 });
  const [editing, setEditing] = useState<{ row: number; col: number; value: string } | null>(null);
  const anchorRef = useRef<CellPos>({ row: 0, col: 0 });
  const dragRef = useRef<'select' | 'fill' | null>(null);
  const fillSourceRef = useRef<CellRange | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const editInputRef = useRef<HTMLInputElement>(null);

  // --- Formula evaluation (ADR 0049): calculated display + cell values for tokens --------------
  const formulasEnabled = config.enableFormulas !== false;
  const computed: ComputedSheet | null = useMemo(
    () => (formulasEnabled ? computeSheet(sheet.cells) : null),
    [formulasEnabled, sheet.cells]
  );

  // --- Publish element value (active sheet → rows; formula cells as result) ------
  useEffect(() => {
    if (!refName) return;
    ctx.register(refName, {
      value: sheetToRows(sheet, computed?.display),
      _type: 'table',
      // Calculated cells under their Excel name: ${page.elements.<ref>.cells.B7}
      cells: computed?.byName ?? {},
      meta: { sheet: sheet.name, sheetCount: sheets.length },
    });
  }, [sheet, sheets.length, refName, ctx, computed]);

  useEffect(() => {
    return () => {
      if (refName) ctx.unregister(refName);
    };
  }, [refName, ctx]);

  // --- End drag selection globally ----------------------------------------------------------
  useEffect(() => {
    const stop = () => {
      if (dragRef.current === 'fill' && fillSourceRef.current) {
        const source = fillSourceRef.current;
        const target = normalizeRange({
          r1: Math.min(source.r1, selection.r1, selection.r2),
          c1: Math.min(source.c1, selection.c1, selection.c2),
          r2: Math.max(source.r2, selection.r1, selection.r2),
          c2: Math.max(source.c2, selection.c1, selection.c2),
        });
        updateSheet((s) => withCells(s, fillRange(s.cells, source, target)));
        setSelection(target);
        fillSourceRef.current = null;
      }
      dragRef.current = null;
    };
    window.addEventListener('mouseup', stop);
    return () => window.removeEventListener('mouseup', stop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selection]);

  // --- Undo/redo (ADR 0052): snapshot stacks over the immutable SheetStates ------------------
  const historyRef = useRef<{ past: SheetState[]; future: SheetState[] }>({ past: [], future: [] });
  const HISTORY_LIMIT = 50;

  const updateSheet = useCallback(
    (fn: (s: SheetState) => SheetState) => {
      setSheets((prev) =>
        prev.map((s, i) => {
          if (i !== active) return s;
          const next = fn(s);
          if (next !== s) {
            historyRef.current.past = [...historyRef.current.past.slice(-HISTORY_LIMIT + 1), s];
            historyRef.current.future = [];
          }
          return next;
        })
      );
    },
    [active]
  );

  const undo = useCallback(() => {
    const { past, future } = historyRef.current;
    const previous = past[past.length - 1];
    if (!previous) return;
    setSheets((prev) =>
      prev.map((s, i) => {
        if (i !== active) return s;
        historyRef.current = { past: past.slice(0, -1), future: [s, ...future] };
        return previous;
      })
    );
  }, [active]);

  const redo = useCallback(() => {
    const { past, future } = historyRef.current;
    const next = future[0];
    if (!next) return;
    setSheets((prev) =>
      prev.map((s, i) => {
        if (i !== active) return s;
        historyRef.current = { past: [...past, s], future: future.slice(1) };
        return next;
      })
    );
  }, [active]);

  // Switching sheets invalidates the history (it applies per active sheet).
  useEffect(() => {
    historyRef.current = { past: [], future: [] };
  }, [active]);

  // --- Cell/range interaction -----------------------------------------------------------
  const focusGrid = () => containerRef.current?.focus();

  const selectCell = (row: number, col: number, extend: boolean) => {
    if (extend) {
      setSelection(rangeFromPositions(anchorRef.current, { row, col }));
    } else {
      anchorRef.current = { row, col };
      setSelection(singleCellRange({ row, col }));
    }
    setCursor({ row, col });
  };

  const handleCellMouseDown = (row: number, col: number, shift: boolean) => {
    if (editing) commitEdit(editing.value, null);
    dragRef.current = 'select';
    selectCell(row, col, shift);
    focusGrid();
  };

  const handleCellMouseEnter = (row: number, col: number) => {
    if (!dragRef.current) return;
    if (dragRef.current === 'select') {
      setSelection(rangeFromPositions(anchorRef.current, { row, col }));
      setCursor({ row, col });
    } else if (dragRef.current === 'fill' && fillSourceRef.current) {
      const src = fillSourceRef.current;
      setSelection(
        normalizeRange({
          r1: Math.min(src.r1, row),
          c1: Math.min(src.c1, col),
          r2: Math.max(src.r2, row),
          c2: Math.max(src.c2, col),
        })
      );
    }
  };

  const handleFillHandleMouseDown = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!editable) return;
    dragRef.current = 'fill';
    fillSourceRef.current = normalizeRange(selection);
  };

  // --- Editing ----------------------------------------------------------------------------
  const startEdit = (row: number, col: number, initial?: string) => {
    if (!editable) return;
    const current = sheet.cells[row]?.[col] ?? '';
    setEditing({ row, col, value: initial ?? current });
    setCursor({ row, col });
    requestAnimationFrame(() => editInputRef.current?.focus());
  };

  const commitEdit = (value: string, move: NavKey | null) => {
    if (!editing) return;
    const { row, col } = editing;
    updateSheet((s) => modelSetCell(s, row, col, value));
    setEditing(null);
    if (move) {
      const next = moveCursor({ row, col }, move, Math.max(maxRow, row), Math.max(maxCol, col));
      anchorRef.current = next;
      setSelection(singleCellRange(next));
      setCursor(next);
    }
    focusGrid();
  };

  const clearSelection = () => {
    if (!editable) return;
    const n = normalizeRange(selection);
    updateSheet((s) => {
      let next = s;
      for (let r = n.r1; r <= n.r2; r++) {
        for (let c = n.c1; c <= n.c2; c++) {
          next = modelSetCell(next, r, c, '');
        }
      }
      return next;
    });
  };

  // --- Keyboard (outside edit mode) --------------------------------------------------
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (editing) return;
    const { row, col } = cursor;

    const navKey: NavKey | null =
      e.key === 'ArrowUp'
        ? 'ArrowUp'
        : e.key === 'ArrowDown'
          ? 'ArrowDown'
          : e.key === 'ArrowLeft'
            ? 'ArrowLeft'
            : e.key === 'ArrowRight'
              ? 'ArrowRight'
              : e.key === 'Tab'
                ? e.shiftKey
                  ? 'ShiftTab'
                  : 'Tab'
                : e.key === 'Enter'
                  ? e.shiftKey
                    ? 'ShiftEnter'
                    : 'Enter'
                  : null;

    if (navKey) {
      e.preventDefault();
      const next = moveCursor({ row, col }, navKey, maxRow, maxCol);
      if (
        e.shiftKey &&
        (navKey === 'ArrowUp' ||
          navKey === 'ArrowDown' ||
          navKey === 'ArrowLeft' ||
          navKey === 'ArrowRight')
      ) {
        setSelection(rangeFromPositions(anchorRef.current, next));
        setCursor(next);
      } else {
        anchorRef.current = next;
        setSelection(singleCellRange(next));
        setCursor(next);
      }
      return;
    }

    if (e.key === 'F2') {
      e.preventDefault();
      startEdit(row, col);
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      clearSelection();
      return;
    }
    // Undo/redo + search (ADR 0052); all other Ctrl/Cmd shortcuts go to onCopy/onCut/onPaste.
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey && editable) {
        e.preventDefault();
        undo();
        return;
      }
      if (((key === 'z' && e.shiftKey) || key === 'y') && editable) {
        e.preventDefault();
        redo();
        return;
      }
      if (key === 'f') {
        e.preventDefault();
        setSearchOpen(true);
        requestAnimationFrame(() => searchInputRef.current?.focus());
        return;
      }
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (PRINTABLE.test(e.key) && editable) {
      e.preventDefault();
      startEdit(row, col, e.key);
    }
  };

  // --- Clipboard (Excel-compatible TSV) -----------------------------------------------
  const handleCopy = (e: React.ClipboardEvent) => {
    if (editing) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', serializeRange(sheet.cells, selection));
  };

  const handleCut = (e: React.ClipboardEvent) => {
    if (editing) return;
    handleCopy(e);
    clearSelection();
  };

  const handlePaste = (e: React.ClipboardEvent) => {
    if (editing || !editable) return;
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    if (!text) return;
    const pasted = parseClipboard(text);
    const anchor = { row: normalizeRange(selection).r1, col: normalizeRange(selection).c1 };
    updateSheet((s) => withCells(s, applyPaste(s.cells, anchor, pasted)));
    setSelection(
      normalizeRange({
        r1: anchor.row,
        c1: anchor.col,
        r2: anchor.row + pasted.length - 1,
        c2: anchor.col + pasted.reduce((m, r) => Math.max(m, r.length), 0) - 1,
      })
    );
  };

  // --- Sheet management ---------------------------------------------------------------------
  const handleAddSheet = () => {
    setSheets((prev) => [
      ...prev,
      buildSheet({
        name: `${t('spreadsheet.sheet')} ${prev.length + 1}`,
        blankRows: config.rows ?? 20,
        blankCols: config.cols ?? 8,
      }),
    ]);
    setActive(sheets.length);
  };

  const handleRenameSheet = (index: number) => {
    const current = sheets[index];
    if (!current) return;
    const name = window.prompt(t('spreadsheet.renameSheet'), current.name);
    if (name && name.trim()) {
      setSheets((prev) => prev.map((s, i) => (i === index ? renameSheet(s, name.trim()) : s)));
    }
  };

  // --- Find & replace (ADR 0052) ------------------------------------------------------------
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [replaceTerm, setReplaceTerm] = useState('');
  const [searchInfo, setSearchInfo] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  const handleFindNext = () => {
    const hit = findCell(sheet.cells, searchTerm, cursor);
    if (!hit) {
      setSearchInfo(t('spreadsheet.searchNoHit'));
      return;
    }
    setSearchInfo('');
    anchorRef.current = hit;
    setSelection(singleCellRange(hit));
    setCursor(hit);
  };

  const handleReplaceAll = () => {
    if (!editable) return;
    let replaced = 0;
    updateSheet((s) => {
      const result = replaceAllCells(s, searchTerm, replaceTerm);
      replaced = result.count;
      return result.sheet;
    });
    setSearchInfo(t('spreadsheet.replacedCount', { count: replaced }));
  };

  // --- Drag column width (ADR 0052) ---------------------------------------------------------
  const resizeRef = useRef<{ col: number; startX: number; startWidth: number } | null>(null);

  const handleResizeMouseDown = (e: React.MouseEvent, colIndex: number) => {
    e.preventDefault();
    e.stopPropagation();
    const th = (e.target as HTMLElement).closest('th');
    resizeRef.current = {
      col: colIndex,
      startX: e.clientX,
      startWidth: sheet.columns[colIndex]?.width ?? th?.offsetWidth ?? 96,
    };
    const onMove = (ev: MouseEvent) => {
      const r = resizeRef.current;
      if (!r) return;
      updateSheet((s) => setColumnWidth(s, r.col, r.startWidth + (ev.clientX - r.startX)));
    };
    const onUp = () => {
      resizeRef.current = null;
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  // --- Import/export (ADR 0051) ---------------------------------------------------------------
  const allowImportExport = config.allowImportExport !== false;
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');

  const handleImportFile = async (file: File) => {
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    const format = ext === 'xlsx' ? 'xlsx' : ext === 'json' ? 'json' : 'csv';
    setImporting(true);
    setImportError('');
    try {
      // Raw bytes like the attachment upload (FileUploadElement) — bypasses the 1mb JSON limit.
      const token = useAuthStore.getState().token;
      const headers: Record<string, string> = { 'Content-Type': 'application/octet-stream' };
      if (token) headers['Authorization'] = `Bearer ${token}`;
      Object.assign(headers, ansichtKopf());
      const res = await fetch(`/api/apps/${appId}/parse-table?format=${format}`, {
        method: 'POST',
        headers,
        body: file,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { message?: string } | null;
        throw new Error(body?.message ?? `HTTP ${res.status}`);
      }
      const json = (await res.json()) as { data: { rows: Record<string, unknown>[] } };
      const name = file.name.replace(/\.[^.]+$/, '') || sheet.name;
      updateSheet(() => buildSheet({ name, rows: json.data.rows }));
      setSelection(singleCellRange({ row: 0, col: 0 }));
      setCursor({ row: 0, col: 0 });
    } catch (err) {
      setImportError(apiErrorLine(err, t));
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleExportCsv = () => {
    const csv = sheetToCsv(sheet, computed?.display);
    // UTF-8 BOM, so that Excel recognizes umlauts in the CSV correctly.
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${sheet.name || 'spreadsheet'}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // --- Cell comments (ADR 0053) --------------------------------------------------------------
  const handleComment = () => {
    const existing = sheet.comments?.[styleKey(cursor.row, cursor.col)]?.text ?? '';
    const text = window.prompt(t('spreadsheet.commentPrompt'), existing);
    if (text === null) return; // canceled; empty text deletes the comment
    const author = useAuthStore.getState().user?.username ?? '';
    updateSheet((s) => setComment(s, cursor.row, cursor.col, text, author));
  };

  // --- Fill column with AI (ADR 0053): ONE ai/chat call, result undoable ---------------
  const [aiFilling, setAiFilling] = useState(false);
  const [aiFillError, setAiFillError] = useState('');

  const handleAiFill = async () => {
    const instruction = window.prompt(t('spreadsheet.aiFillPrompt'));
    if (!instruction || !instruction.trim()) return;
    // Collect faithful to the row index (empty rows stay empty — unlike sheetToRows).
    const kandidaten = sheet.cells
      .map((row, ri) => {
        const data: Record<string, unknown> = {};
        sheet.columns.forEach((c, ci) => {
          data[c.key] = computed ? (computed.display[ri]?.[ci] ?? row[ci] ?? '') : (row[ci] ?? '');
        });
        return { ri, data, empty: row.every((c) => (c ?? '').trim() === '') };
      })
      .filter((r) => !r.empty)
      .slice(0, AI_FILL_MAX_ROWS);
    // Only as many rows as fit into one message — the server caps the length (ADR 0176).
    const passend = fitAiFillRows(
      instruction.trim(),
      kandidaten.map((r) => r.data)
    ).length;
    const sourceRows = kandidaten.slice(0, passend);
    if (sourceRows.length === 0) return;

    setAiFilling(true);
    setAiFillError('');
    try {
      const res = await api.post<{ data: { reply: string } }>(`/api/apps/${appId}/ai/chat`, {
        // The fixed system prompt of the fill lives on the server; the sheet names only itself
        // (ADR 0178) — a prompt sent along could be swapped for any other.
        pageId,
        elementId: element.id,
        messages: [
          {
            role: 'user',
            content: buildAiFillUserPrompt(
              instruction.trim(),
              sourceRows.map((r) => r.data)
            ),
          },
        ],
      });
      const values = parseAiFillReply(res.data.reply, sourceRows.length);
      if (!values) throw new Error(t('spreadsheet.aiFillBadReply'));
      const targetCol = cursor.col;
      // One updateSheet call = one undo step for the whole fill.
      updateSheet((s) => {
        let next = s;
        values.forEach((value, i) => {
          const target = sourceRows[i];
          if (target) next = modelSetCell(next, target.ri, targetCol, value);
        });
        return next;
      });
    } catch (err) {
      // A block by the AI quota, in the user's language (ADR 0181).
      setAiFillError(aiErrorText(t, err));
    } finally {
      setAiFilling(false);
    }
  };

  // --- Saving ----------------------------------------------------------------------------
  const [saving, setSaving] = useState(false);
  const handleSave = async () => {
    if (!config.saveActionId) return;
    setSaving(true);
    const paramKey = config.saveDataParam ?? 'spreadsheet_data';
    const ok = await runElementServerAction(config.saveActionId, {
      ctx,
      navigate: (o) => navigate(o as never),
      ...(refName ? { source: refName } : {}),
      extraParams: { [paramKey]: JSON.stringify(sheetToRows(sheet, computed?.display)) },
    });
    setSaving(false);
    if (!ok) console.warn('[spreadsheet] Speicher-Aktion fehlgeschlagen');
  };

  const headerLabel = useCallback(
    (col: SpreadsheetColumn, index: number) =>
      config.columnHeaders === 'letters' ? columnLetter(index) : col.title,
    [config.columnHeaders]
  );

  const showRowNumbers = config.showRowNumbers !== false;
  const frozenFirst = config.freezeFirstColumn === true;
  const sel = useMemo(() => normalizeRange(selection), [selection]);

  // --- Formats & styles (ADR 0050) -------------------------------------------------------------
  const showFormatToolbar = editable && config.showFormatToolbar !== false;
  const cursorStyle: CellStyle = styleAt(sheet.styles, cursor.row, cursor.col);
  const cursorFormat: ColumnFormat = sheet.columns[cursor.col]?.format ?? 'text';

  const applyStyle = (patch: Partial<Record<keyof CellStyle, CellStyle[keyof CellStyle] | null>>) =>
    updateSheet((s) => ({
      ...s,
      styles: setRangeStyle(s.styles ?? {}, normalizeRange(selection), patch),
    }));

  return (
    <div className="h-full flex flex-col rounded-lg border border-edge bg-surface overflow-hidden">
      {/* Toolbar */}
      <div className="flex items-center gap-1 px-2 py-1.5 border-b border-edge bg-surface-muted text-xs">
        {title && <span className="font-medium text-content mr-2 truncate">{title}</span>}
        {editable && config.allowAddRows !== false && (
          <ToolbarButton onClick={() => updateSheet((s) => addRow(s))}>
            {t('spreadsheet.addRow')}
          </ToolbarButton>
        )}
        {editable && config.allowAddRows !== false && (
          <ToolbarButton onClick={() => updateSheet((s) => removeRow(s, sel.r2))}>
            {t('spreadsheet.removeRow')}
          </ToolbarButton>
        )}
        {editable && config.allowAddCols !== false && (
          <ToolbarButton onClick={() => updateSheet((s) => addColumn(s))}>
            {t('spreadsheet.addColumn')}
          </ToolbarButton>
        )}
        {editable && config.allowAddCols !== false && (
          <ToolbarButton onClick={() => updateSheet((s) => removeColumn(s, sel.c2))}>
            {t('spreadsheet.removeColumn')}
          </ToolbarButton>
        )}
        {showFormatToolbar && (
          <>
            <span className="w-px h-4 bg-edge mx-1" aria-hidden />
            <ToolbarButton
              onClick={() => applyStyle({ bold: cursorStyle.bold ? null : true })}
              active={Boolean(cursorStyle.bold)}
              ariaLabel={t('spreadsheet.bold')}
            >
              <span className="font-bold">B</span>
            </ToolbarButton>
            <ToolbarButton
              onClick={() => applyStyle({ italic: cursorStyle.italic ? null : true })}
              active={Boolean(cursorStyle.italic)}
              ariaLabel={t('spreadsheet.italic')}
            >
              <span className="italic">I</span>
            </ToolbarButton>
            <select
              value={cursorStyle.align ?? 'left'}
              onChange={(e) =>
                applyStyle({
                  align: e.target.value === 'left' ? null : (e.target.value as CellStyle['align']),
                })
              }
              aria-label={t('spreadsheet.align')}
              className="px-1 py-0.5 rounded border border-edge bg-surface text-content text-xs"
            >
              <option value="left">{t('spreadsheet.alignLeft')}</option>
              <option value="center">{t('spreadsheet.alignCenter')}</option>
              <option value="right">{t('spreadsheet.alignRight')}</option>
            </select>
            <select
              value={cursorStyle.tone ?? ''}
              onChange={(e) =>
                applyStyle({ tone: e.target.value === '' ? null : (e.target.value as CellTone) })
              }
              aria-label={t('spreadsheet.tone')}
              className="px-1 py-0.5 rounded border border-edge bg-surface text-content text-xs"
            >
              <option value="">{t('spreadsheet.toneNone')}</option>
              <option value="red">{t('spreadsheet.toneRed')}</option>
              <option value="green">{t('spreadsheet.toneGreen')}</option>
              <option value="amber">{t('spreadsheet.toneAmber')}</option>
              <option value="blue">{t('spreadsheet.toneBlue')}</option>
            </select>
            <select
              value={cursorFormat}
              onChange={(e) =>
                updateSheet((s) => setColumnFormat(s, cursor.col, e.target.value as ColumnFormat))
              }
              aria-label={t('spreadsheet.columnFormat')}
              className="px-1 py-0.5 rounded border border-edge bg-surface text-content text-xs"
            >
              <option value="text">{t('spreadsheet.formatText')}</option>
              <option value="number">{t('spreadsheet.formatNumber')}</option>
              <option value="currency">{t('spreadsheet.formatCurrency')}</option>
              <option value="percent">{t('spreadsheet.formatPercent')}</option>
              <option value="date">{t('spreadsheet.formatDate')}</option>
            </select>
          </>
        )}
        {allowImportExport && (
          <>
            <span className="w-px h-4 bg-edge mx-1" aria-hidden />
            {editable && (
              <ToolbarButton onClick={() => fileInputRef.current?.click()} disabled={importing}>
                {importing ? t('spreadsheet.importing') : t('spreadsheet.import')}
              </ToolbarButton>
            )}
            <ToolbarButton onClick={handleExportCsv}>{t('spreadsheet.exportCsv')}</ToolbarButton>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.json,.xlsx"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleImportFile(file);
              }}
            />
            {importError && (
              <span
                className="text-red-500 dark:text-red-400 truncate max-w-64"
                title={importError}
              >
                {importError}
              </span>
            )}
          </>
        )}
        {editable && (
          <ToolbarButton onClick={handleComment}>{t('spreadsheet.comment')}</ToolbarButton>
        )}
        {editable && config.enableAiFill === true && (
          <ToolbarButton onClick={() => void handleAiFill()} disabled={aiFilling}>
            {aiFilling ? t('spreadsheet.aiFilling') : t('spreadsheet.aiFill')}
          </ToolbarButton>
        )}
        {aiFillError && (
          <span className="text-red-500 dark:text-red-400 truncate max-w-64" title={aiFillError}>
            {aiFillError}
          </span>
        )}
        {config.saveActionId ? (
          <ToolbarButton onClick={() => void handleSave()} disabled={saving} primary>
            {saving ? t('spreadsheet.saving') : t('spreadsheet.save')}
          </ToolbarButton>
        ) : null}
      </div>

      {/* Find & replace (Ctrl+F, ADR 0052) */}
      {searchOpen && (
        <div className="flex items-center gap-1 px-2 py-1 border-b border-edge bg-surface-muted text-xs">
          <input
            ref={searchInputRef}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleFindNext();
              } else if (e.key === 'Escape') {
                setSearchOpen(false);
                focusGrid();
              }
            }}
            placeholder={t('spreadsheet.searchPlaceholder')}
            className="px-2 py-0.5 rounded border border-edge bg-surface text-content w-40"
          />
          <ToolbarButton onClick={handleFindNext}>{t('spreadsheet.findNext')}</ToolbarButton>
          {editable && (
            <>
              <input
                value={replaceTerm}
                onChange={(e) => setReplaceTerm(e.target.value)}
                placeholder={t('spreadsheet.replacePlaceholder')}
                className="px-2 py-0.5 rounded border border-edge bg-surface text-content w-40"
              />
              <ToolbarButton onClick={handleReplaceAll}>
                {t('spreadsheet.replaceAll')}
              </ToolbarButton>
            </>
          )}
          {searchInfo && <span className="text-content-muted">{searchInfo}</span>}
          <ToolbarButton
            onClick={() => {
              setSearchOpen(false);
              focusGrid();
            }}
            ariaLabel={t('common.close')}
          >
            ✕
          </ToolbarButton>
        </div>
      )}

      {/* Grid */}
      <div
        ref={containerRef}
        tabIndex={0}
        onKeyDown={handleKeyDown}
        onCopy={handleCopy}
        onCut={handleCut}
        onPaste={handlePaste}
        className="flex-1 overflow-auto outline-none focus:ring-2 focus:ring-inset focus:ring-blue-400/60"
      >
        <table className="border-collapse text-xs select-none">
          <thead>
            <tr>
              {showRowNumbers && (
                <th className="sticky top-0 left-0 z-20 w-10 bg-surface-muted border border-edge" />
              )}
              {sheet.columns.map((col, ci) => (
                <th
                  key={col.key}
                  onMouseDown={() => {
                    anchorRef.current = { row: 0, col: ci };
                    setSelection({ r1: 0, c1: ci, r2: maxRow, c2: ci });
                    setCursor({ row: 0, col: ci });
                    focusGrid();
                  }}
                  style={col.width ? { minWidth: col.width, maxWidth: col.width } : undefined}
                  className={[
                    'sticky top-0 min-w-[6rem] px-2 py-1 font-semibold text-content-muted bg-surface-muted border border-edge cursor-pointer whitespace-nowrap',
                    frozenFirst && ci === 0
                      ? `${showRowNumbers ? 'left-10' : 'left-0'} z-20`
                      : 'z-10',
                  ].join(' ')}
                >
                  {headerLabel(col, ci)}
                  {editable && (
                    <span
                      onMouseDown={(e) => handleResizeMouseDown(e, ci)}
                      title={t('spreadsheet.resizeColumn')}
                      className="absolute top-0 -right-0.5 h-full w-1.5 cursor-col-resize hover:bg-blue-400/60"
                    />
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.cells.map((row, ri) => (
              <tr key={ri}>
                {showRowNumbers && (
                  <td
                    onMouseDown={() => {
                      anchorRef.current = { row: ri, col: 0 };
                      setSelection({ r1: ri, c1: 0, r2: ri, c2: maxCol });
                      setCursor({ row: ri, col: 0 });
                      focusGrid();
                    }}
                    className="sticky left-0 z-10 w-10 text-center px-1 py-0.5 text-content-faint bg-surface-muted border border-edge cursor-pointer"
                  >
                    {ri + 1}
                  </td>
                )}
                {sheet.columns.map((col, ci) => {
                  const inSel = isInRange(sel, ri, ci);
                  const isCursor = cursor.row === ri && cursor.col === ci;
                  const isEditing = editing?.row === ri && editing?.col === ci;
                  const isCorner = sel.r2 === ri && sel.c2 === ci;
                  // Cell background (ADR 0050): selection > conditional rule > cell tone > base surface.
                  const shownForTone = computed
                    ? (computed.display[ri]?.[ci] ?? row[ci] ?? '')
                    : (row[ci] ?? '');
                  const tone =
                    conditionalTone(shownForTone, col.key, config.conditionalFormats) ??
                    sheet.styles?.[styleKey(ri, ci)]?.tone ??
                    null;
                  return (
                    <td
                      key={col.key}
                      onMouseDown={(e) => handleCellMouseDown(ri, ci, e.shiftKey)}
                      onMouseEnter={() => handleCellMouseEnter(ri, ci)}
                      onDoubleClick={() => startEdit(ri, ci)}
                      className={[
                        'min-w-[6rem] h-6 px-2 py-0.5 border border-edge align-middle whitespace-nowrap',
                        frozenFirst && ci === 0
                          ? `sticky ${showRowNumbers ? 'left-10' : 'left-0'} z-[5]`
                          : 'relative',
                        inSel
                          ? 'bg-blue-100 dark:bg-blue-900/40'
                          : tone
                            ? toneClasses[tone]
                            : 'bg-surface',
                        isCursor ? 'outline outline-2 -outline-offset-2 outline-blue-500' : '',
                      ].join(' ')}
                    >
                      {isEditing ? (
                        <input
                          ref={editInputRef}
                          value={editing.value}
                          onChange={(e) => setEditing({ row: ri, col: ci, value: e.target.value })}
                          onBlur={() => commitEdit(editing.value, null)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              commitEdit(editing.value, e.shiftKey ? 'ShiftEnter' : 'Enter');
                            } else if (e.key === 'Tab') {
                              e.preventDefault();
                              commitEdit(editing.value, e.shiftKey ? 'ShiftTab' : 'Tab');
                            } else if (e.key === 'Escape') {
                              e.preventDefault();
                              setEditing(null);
                              focusGrid();
                            }
                          }}
                          className="absolute inset-0 w-full h-full px-2 text-xs bg-surface text-content outline outline-2 -outline-offset-2 outline-blue-500"
                        />
                      ) : (
                        (() => {
                          const raw = row[ci] ?? '';
                          const computedShown = computed
                            ? (computed.display[ri]?.[ci] ?? raw)
                            : raw;
                          const shown = formatCellDisplay(computedShown, col.format, locale);
                          const isError = isFormula(raw) && computedShown.startsWith('#');
                          const invalid = !validateCell(raw, col);
                          const style = sheet.styles?.[styleKey(ri, ci)];
                          const comment = sheet.comments?.[styleKey(ri, ci)];
                          // Tooltip layers: formula → comment → validation hint.
                          const tooltip = [
                            computed && isFormula(raw) ? raw : null,
                            comment ? `${comment.text} — ${comment.author}` : null,
                            invalid ? t('spreadsheet.invalidCell') : null,
                          ]
                            .filter(Boolean)
                            .join('\n');
                          return (
                            <span
                              title={tooltip || undefined}
                              className={[
                                'block overflow-hidden text-ellipsis',
                                isError
                                  ? 'text-red-600 dark:text-red-400 font-medium'
                                  : 'text-content',
                                style ? styleClasses(style) : '',
                                invalid
                                  ? 'underline decoration-red-500 decoration-wavy underline-offset-2'
                                  : '',
                              ].join(' ')}
                            >
                              {shown}
                            </span>
                          );
                        })()
                      )}
                      {sheet.comments?.[styleKey(ri, ci)] && !isEditing && (
                        <span
                          aria-hidden
                          className="absolute top-0 right-0 border-t-[6px] border-l-[6px] border-t-amber-500 border-l-transparent"
                        />
                      )}
                      {isCorner && editable && !isEditing && (
                        <span
                          onMouseDown={handleFillHandleMouseDown}
                          title={t('spreadsheet.fillHandle')}
                          className="absolute -bottom-0.5 -right-0.5 w-2 h-2 bg-blue-500 border border-white dark:border-gray-800 cursor-crosshair z-10"
                        />
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Sheet tabs */}
      <div className="flex items-center gap-1 px-2 py-1 border-t border-edge bg-surface-muted text-xs overflow-x-auto">
        {sheets.map((s, i) => (
          <button
            key={i}
            type="button"
            onClick={() => setActive(i)}
            onDoubleClick={() => config.allowAddSheets !== false && handleRenameSheet(i)}
            className={[
              'px-2 py-0.5 rounded-t border-b-2 whitespace-nowrap',
              i === active
                ? 'border-blue-500 text-content font-medium bg-surface'
                : 'border-transparent text-content-muted hover:text-content',
            ].join(' ')}
          >
            {s.name}
          </button>
        ))}
        {config.allowAddSheets !== false && (
          <button
            type="button"
            onClick={handleAddSheet}
            title={t('spreadsheet.addSheet')}
            className="px-1.5 py-0.5 text-content-muted hover:text-content"
          >
            +
          </button>
        )}
      </div>
    </div>
  );
}

function ToolbarButton({
  children,
  onClick,
  disabled,
  primary,
  active,
  ariaLabel,
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  primary?: boolean;
  active?: boolean;
  ariaLabel?: string;
}) {
  const akzent = useAkzent();
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-pressed={active}
      className={[
        'px-2 py-0.5 rounded text-xs font-medium disabled:opacity-50',
        primary
          ? akzent('knopf')
          : active
            ? 'bg-blue-100 dark:bg-blue-900/40 text-content'
            : 'text-content-muted hover:text-content hover:bg-surface',
      ].join(' ')}
    >
      {children}
    </button>
  );
}

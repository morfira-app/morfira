import { describe, it, expect } from 'vitest';
import {
  tableConfigSchema,
  chartConfigSchema,
  kpiConfigSchema,
  buttonConfigSchema,
  inputConfigSchema,
  textConfigSchema,
} from '../element-configs.js';
import { dataSourceSchema } from '../data-source.js';
import { createAccessRequestSchema, resolveAccessRequestSchema } from '../rbac.js';
import { pagemetaSchema, pageLayoutSchema } from '../page.js';
import { appBundleSchema } from '../app-transfer.js';
import { appThemeSchema, appearanceSchema } from '../application.js';
import { actionStepSchema } from '../action.js';

describe('tableConfigSchema', () => {
  it('accepts valid minimal config', () => {
    const result = tableConfigSchema.safeParse({ columns: [], options: {} });
    expect(result.success).toBe(true);
  });

  it('applies defaults (pagination: true, pageSize: 25)', () => {
    const result = tableConfigSchema.safeParse({ columns: [], options: {} });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.options.pagination).toBe(true);
      expect(result.data.options.pageSize).toBe(25);
    }
  });

  it('rejects columns as non-array', () => {
    expect(tableConfigSchema.safeParse({ columns: 'not-array' }).success).toBe(false);
  });

  it('rejects pageSize out of range, small pages are fine (ADR 0401)', () => {
    expect(tableConfigSchema.safeParse({ columns: [], options: { pageSize: 0 } }).success).toBe(
      false
    );
    expect(tableConfigSchema.safeParse({ columns: [], options: { pageSize: 3 } }).success).toBe(
      true
    );
    expect(tableConfigSchema.safeParse({ columns: [], options: { pageSize: 9999 } }).success).toBe(
      false
    );
  });

  it('accepts valid column definitions', () => {
    const result = tableConfigSchema.safeParse({
      columns: [{ field: 'id', title: 'ID', visible: true }],
      options: {},
    });
    expect(result.success).toBe(true);
  });
});

describe('chartConfigSchema', () => {
  it('accepts valid chart config', () => {
    const result = chartConfigSchema.safeParse({
      chartType: 'bar',
      labelColumn: 'month',
      datasetColumns: [{ field: 'revenue', label: 'Umsatz' }],
      options: {},
    });
    expect(result.success).toBe(true);
  });

  it('rejects unknown chart type', () => {
    expect(
      chartConfigSchema.safeParse({ chartType: 'unknown', labelColumn: 'x', datasetColumns: [] })
        .success
    ).toBe(false);
  });
});

describe('kpiConfigSchema', () => {
  it('accepts valid KPI config with defaults', () => {
    const result = kpiConfigSchema.safeParse({ label: 'Umsatz' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.valueColumn).toBe('value');
    }
  });

  it('rejects missing label', () => {
    expect(kpiConfigSchema.safeParse({}).success).toBe(false);
  });
});

describe('buttonConfigSchema', () => {
  it('accepts valid button config', () => {
    const result = buttonConfigSchema.safeParse({
      label: 'Speichern',
      action: { type: 'navigate', params: { url: '/home' } },
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.variant).toBe('primary');
    }
  });

  it('rejects unknown action type', () => {
    expect(buttonConfigSchema.safeParse({ label: 'X', action: { type: 'unknown' } }).success).toBe(
      false
    );
  });
});

describe('inputConfigSchema', () => {
  it('accepts valid input config', () => {
    expect(inputConfigSchema.safeParse({ paramKey: 'status', label: 'Status' }).success).toBe(true);
  });

  it('rejects missing paramKey', () => {
    expect(inputConfigSchema.safeParse({ label: 'Status' }).success).toBe(false);
  });
});

describe('textConfigSchema', () => {
  it('accepts markdown config with default renderAs', () => {
    const result = textConfigSchema.safeParse({ content: '# Hello' });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.renderAs).toBe('markdown');
    }
  });
});

describe('dataSourceSchema', () => {
  it('accepts SQL data source', () => {
    expect(dataSourceSchema.safeParse({ type: 'sql', query: 'SELECT 1' }).success).toBe(true);
  });

  it('accepts static data source', () => {
    expect(dataSourceSchema.safeParse({ type: 'static', staticData: [{ id: 1 }] }).success).toBe(
      true
    );
  });

  it('rejects unknown type', () => {
    expect(dataSourceSchema.safeParse({ type: 'unknown' }).success).toBe(false);
  });

  it('accepts a relative endpoint path (N1: absolute-URL/SSRF check moved to runtime)', () => {
    // With an httpConnectorId the endpoint is a relative path at the connector's base URL, so the
    // schema no longer enforces `.url()`; assertPublicHttpUrl validates the composed URL at runtime.
    expect(
      dataSourceSchema.safeParse({ type: 'api', endpoint: '/v1/items', httpConnectorId: 3 }).success
    ).toBe(true);
  });
});

describe('pagemetaSchema', () => {
  it('accepts valid page meta', () => {
    expect(pagemetaSchema.safeParse({ title: 'Dashboard', pageType: 'dashboard' }).success).toBe(
      true
    );
  });

  it('rejects empty title', () => {
    expect(pagemetaSchema.safeParse({ title: '', pageType: 'standard' }).success).toBe(false);
  });

  it('rejects unknown pageType', () => {
    expect(pagemetaSchema.safeParse({ title: 'X', pageType: 'unknown' }).success).toBe(false);
  });

  it('accepts title, help, heading and description as $i18n nodes (ADR 0026)', () => {
    const t = (de: string, en: string) => ({ $i18n: { de, en } });
    const meta = {
      title: t('Kunden', 'Customers'),
      help: t('Hilfe', 'Help'),
      heading: t('Alle Kunden', 'All customers'),
      description: t('Liste', 'List'),
      pageType: 'standard',
    };
    expect(pagemetaSchema.safeParse(meta).success).toBe(true);
    // One language is enough — the other falls back.
    expect(
      pagemetaSchema.safeParse({ title: { $i18n: { en: 'X' } }, pageType: 'form' }).success
    ).toBe(true);
  });

  it('rejects a title that is empty in every language', () => {
    for (const title of [{ $i18n: {} }, { $i18n: { de: '', en: '' } }]) {
      expect(pagemetaSchema.safeParse({ title, pageType: 'standard' }).success).toBe(false);
    }
  });

  it('keeps the help limit per language', () => {
    const lang = 'x'.repeat(20_001);
    expect(pagemetaSchema.safeParse({ title: 'X', pageType: 'standard', help: lang }).success).toBe(
      false
    );
    const help = { $i18n: { de: 'kurz', en: lang } };
    expect(pagemetaSchema.safeParse({ title: 'X', pageType: 'standard', help }).success).toBe(
      false
    );
  });
});

describe('pageLayoutSchema', () => {
  it('accepts valid layout', () => {
    const result = pageLayoutSchema.safeParse({ version: 3, items: [] });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.gridCols).toBe(12);
      expect(result.data.rowHeight).toBe(60);
    }
  });

  it('rejects wrong version', () => {
    expect(pageLayoutSchema.safeParse({ version: 2, items: [] }).success).toBe(false);
  });

  it('rejects gridCols > 24', () => {
    expect(pageLayoutSchema.safeParse({ version: 3, gridCols: 25, items: [] }).success).toBe(false);
  });

  it('keeps fill flags and the page fit (ADR 0187)', () => {
    const result = pageLayoutSchema.safeParse({
      version: 3,
      fit: 'viewport',
      items: [
        { elementId: 1, x: 0, y: 0, w: 12, h: 4, fillX: true, fillY: true },
        { elementId: 2, x: 0, y: 4, w: 12, h: 2, fillY: 2 },
      ],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.fit).toBe('viewport');
      expect(result.data.items[0]).toMatchObject({ fillX: true, fillY: true });
      expect(result.data.items[1]?.fillY).toBe(2);
    }
  });

  it('rejects a fill weight that is not a positive integer', () => {
    const item = { elementId: 1, x: 0, y: 0, w: 12, h: 4 };
    for (const fillY of [0, -1, 1.5, 13]) {
      expect(pageLayoutSchema.safeParse({ version: 3, items: [{ ...item, fillY }] }).success).toBe(
        false
      );
    }
    expect(pageLayoutSchema.safeParse({ version: 3, fit: 'fixed', items: [] }).success).toBe(false);
  });
});

describe('reportConfigSchema', () => {
  it('applies page + block defaults', async () => {
    const { reportConfigSchema } = await import('../report.js');
    const parsed = reportConfigSchema.parse({
      blocks: [{ id: 'b1', type: 'text', content: 'Hello ${vars.x}' }],
    });
    expect(parsed.page.size).toBe('A4');
    expect(parsed.page.margin.top).toBe(40);
    const block = parsed.blocks[0]!;
    expect(block.type === 'text' && block.fontSize).toBe(11);
  });

  it('discriminates blocks by type and rejects unknown types', async () => {
    const { reportBlockSchema } = await import('../report.js');
    expect(reportBlockSchema.safeParse({ id: 'b', type: 'spacer', height: 10 }).success).toBe(true);
    expect(reportBlockSchema.safeParse({ id: 'b', type: 'nope' }).success).toBe(false);
  });

  it('accepts the render_report action step', async () => {
    const { actionStepSchema } = await import('../action.js');
    const ok = actionStepSchema.safeParse({
      type: 'render_report',
      reportId: 3,
      filename: 'r.pdf',
    });
    expect(ok.success).toBe(true);
    expect(actionStepSchema.safeParse({ type: 'render_report' }).success).toBe(false);
  });
});

describe('access-request schemas (R6)', () => {
  it('createAccessRequestSchema defaults requestedRole to viewer', () => {
    const r = createAccessRequestSchema.parse({});
    expect(r.requestedRole).toBe('viewer');
  });

  it('resolveAccessRequestSchema requires approve and accepts an optional role override', () => {
    expect(resolveAccessRequestSchema.safeParse({ approve: true }).success).toBe(true);
    expect(resolveAccessRequestSchema.safeParse({ approve: false, role: 'editor' }).success).toBe(
      true
    );
    expect(resolveAccessRequestSchema.safeParse({}).success).toBe(false);
  });
});

describe('appThemeSchema / appMetaSchema (G5)', () => {
  it('accepts a meta with a valid theme (accent + logoUrl) and without one', async () => {
    const { appMetaSchema } = await import('../application.js');
    expect(
      appMetaSchema.safeParse({
        color: '#6366f1',
        theme: { accent: '#ff7800', logoUrl: 'https://x/l.svg' },
      }).success
    ).toBe(true);
    expect(appMetaSchema.safeParse({ icon: 'boxicons:bx-home' }).success).toBe(true);
    expect(appMetaSchema.safeParse({ theme: {} }).success).toBe(true);
  });

  it('rejects a non-hex accent (no free CSS from data)', async () => {
    const { appThemeSchema } = await import('../application.js');
    expect(appThemeSchema.safeParse({ accent: 'red' }).success).toBe(false);
    expect(appThemeSchema.safeParse({ accent: 'url(x)' }).success).toBe(false);
    expect(appThemeSchema.safeParse({ accent: '#1a2b3c' }).success).toBe(true);
  });
});

describe('upsert_record step — generic writer via dataJson', () => {
  it('accepts dataJson with data omitted (generic record-CRUD macro)', () => {
    expect(
      actionStepSchema.safeParse({
        type: 'upsert_record',
        collection: 'projekte',
        dataJson: '${vars.daten}',
      }).success
    ).toBe(true);
  });

  it('still accepts the classic data object', () => {
    expect(
      actionStepSchema.safeParse({ type: 'upsert_record', collection: 'x', data: { name: 'a' } })
        .success
    ).toBe(true);
  });
});

describe('Erscheinungsbild reist im Bündel mit (ADR 0094)', () => {
  it('behält das vollständige Theme in application.meta', () => {
    // Export/import carries `meta` as free JSON — which is why every new field comes along automatically.
    // That is exactly why this test is needed: whoever narrows `meta` later notices it here and not
    // only on an imported app in default gray.
    const theme = {
      preset: 'warm-amber',
      accent: '#b45309',
      accentDark: '#ffb900',
      neutral: 'stone',
      colorScheme: 'light',
      fontFamily: 'Inter, sans-serif',
      density: 'comfortable',
      table: { zebra: 'rows', grid: 'both', header: 'strong', numberFont: 'tabular' },
      // The look generation (ADR 0474) travels along — without it a converted app would be back at 1
      // after the import.
      generation: 2,
    };
    const bundle = {
      morfiraExport: 1,
      application: { slug: 'demo', name: 'Demo', meta: { icon: 'star', theme } },
      pages: [],
    };
    const parsed = appBundleSchema.parse(bundle);
    expect(parsed.application.meta).toEqual({ icon: 'star', theme });
    // And the theme itself is valid against its own schema.
    expect(appThemeSchema.parse(theme)).toEqual(theme);
  });
});

describe('Optik-Generation (ADR 0474)', () => {
  it('am App-Theme: ganze Zahl ab 1, ohne Obergrenze (ein neueres Bündel darf mehr tragen)', () => {
    expect(appThemeSchema.parse({ generation: 1 })).toEqual({ generation: 1 });
    expect(appThemeSchema.parse({ generation: 7 })).toEqual({ generation: 7 });
    for (const kaputt of [0, -1, 1.5, '2']) {
      expect(appThemeSchema.safeParse({ generation: kaputt }).success, String(kaputt)).toBe(false);
    }
  });

  it('nicht an der Instanz-Vorgabe — sie gehört der App und wird nicht vererbt', () => {
    expect(appearanceSchema.parse({ accent: '#2563eb', generation: 2 })).toEqual({
      accent: '#2563eb',
    });
  });
});

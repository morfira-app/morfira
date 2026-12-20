import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Beschreibung } from './use-beschreibung.js';
import { opMonoCls } from './styles.js';

/**
 * Load an API description (ADR 0444): address, file or pasted text (JSON or YAML, up to
 * 16 MB). The server fetches or reads it and creates an index — the same building block in the
 * connector form (draft) and in the operations editor (search).
 */
export default function BeschreibungLaden({
  beschreibung,
  connectorId,
  mitText = false,
}: {
  beschreibung: Beschreibung;
  connectorId?: number | undefined;
  /** Offer pasted text (connector form, formerly “OpenAPI (JSON) einfügen”). */
  mitText?: boolean;
}) {
  const { t } = useTranslation();
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const { laeuft, fehler } = beschreibung;
  return (
    <div className="space-y-1.5" data-testid="beschreibung-laden">
      <div className="flex gap-1.5">
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://…/openapi.json"
          aria-label={t('connectorOps.import.url')}
          className={opMonoCls}
        />
        <button
          type="button"
          onClick={() => void beschreibung.ladenUrl(url, connectorId)}
          disabled={laeuft || url.trim() === ''}
          className="px-2 py-1 text-xs bg-blue-600 text-white rounded hover:bg-blue-700 disabled:opacity-50 shrink-0"
        >
          {t('connectorOps.import.load')}
        </button>
      </div>
      <div className="flex items-center gap-2 text-xs">
        <span className="text-content-faint">{t('connectorOps.import.orFile')}</span>
        <input
          type="file"
          accept=".json,.yaml,.yml,application/json,application/yaml,text/yaml"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void beschreibung.ladenDatei(f, f.name);
          }}
          aria-label={t('connectorOps.import.file')}
          className="text-xs text-content-muted"
        />
      </div>
      {mitText ? (
        <div className="flex gap-1.5 items-start">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={2}
            placeholder={t('connectorOps.import.textPlaceholder')}
            aria-label={t('connectorOps.import.text')}
            className={`${opMonoCls} text-xs`}
          />
          <button
            type="button"
            onClick={() => void beschreibung.ladenDatei(new Blob([text]), 'eingefuegt')}
            disabled={laeuft || text.trim() === ''}
            className="px-2 py-1 text-xs border border-edge-strong rounded hover:bg-surface-muted disabled:opacity-50 shrink-0"
          >
            {t('connectorOps.import.readText')}
          </button>
        </div>
      ) : null}
      {laeuft ? (
        <p className="text-xs text-content-faint flex items-center gap-2">
          {t('connectorOps.import.loading')}
          <button
            type="button"
            onClick={beschreibung.abbrechen}
            data-testid="beschreibung-abbrechen"
            className="underline hover:text-content"
          >
            {t('common.cancel')}
          </button>
        </p>
      ) : null}
      {fehler ? (
        <p className="text-xs text-red-600 dark:text-red-400" role="alert">
          {t(`connectorOps.import.reason.${fehler}`, {
            defaultValue: t('connectorOps.import.reason.unknown'),
          })}
        </p>
      ) : null}
    </div>
  );
}

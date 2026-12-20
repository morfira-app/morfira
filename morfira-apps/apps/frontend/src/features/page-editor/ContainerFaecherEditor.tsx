import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowUp, CornerLeftUp, Plus, Trash2 } from 'lucide-react';
import { getAllElements } from '../elements/registry.js';
import { elementIcon } from '../elements/element-icons.js';
import { elementLabel } from '../elements/element-label.js';
import { useEditorStore, type EditorElement } from './editor-store.js';
import {
  alleKinder,
  darfHinein,
  faecher,
  faecherPatch,
  fachForm,
  kachelBeschriftung,
  type Fach,
} from './container-bearbeiten.js';
import { slotSpanKurz } from './slot-span.js';

/**
 * Slot editor for container children (ADR 0362) — field types `container-slots` (tabs, steps) and
 * `container-children` (container, form, dialog).
 *
 * Before, there was a JSON textarea here into which one typed `[{"label":"…","children":[19964]}]` —
 * with IDs one only learned from the element header. Now a card per slot, the elements
 * as tiles. Structural changes go through the store actions, not through `onChange`: placing an element
 * in a tab also changes the page grid, which no config patch reaches.
 */

const KNOPF =
  'flex h-6 w-6 items-center justify-center rounded text-content-muted hover:bg-surface-muted hover:text-content disabled:cursor-not-allowed disabled:opacity-30';

export default function ContainerFaecherEditor() {
  const { t } = useTranslation();
  const selectedId = useEditorStore((s) => s.selectedElementId);
  const elements = useEditorStore((s) => s.elements);
  const container = elements.find((e) => e.id === selectedId);
  if (!container) return null;
  const form = fachForm(container.element_type);
  if (!form) return null;

  const liste = faecher(container);
  const store = useEditorStore.getState;
  const speichern = (neu: Fach[]) =>
    store().updateConfig(container.id, faecherPatch(container.element_type, neu));

  const fachVerschieben = (index: number, delta: number) => {
    const ziel = index + delta;
    if (ziel < 0 || ziel >= liste.length) return;
    const neu = [...liste];
    [neu[index], neu[ziel]] = [neu[ziel]!, neu[index]!];
    speichern(neu);
  };

  return (
    <div className="space-y-2" data-testid="container-faecher">
      {liste.map((fach, index) => (
        <FachKarte
          key={index}
          container={container}
          liste={liste}
          index={index}
          form={form}
          elements={elements}
          onLabel={(label) => speichern(liste.map((f, i) => (i === index ? { ...f, label } : f)))}
          onRest={(rest) => speichern(liste.map((f, i) => (i === index ? { ...f, rest } : f)))}
          onHoch={() => fachVerschieben(index, -1)}
          onRunter={() => fachVerschieben(index, 1)}
        />
      ))}
      {form === 'liste' && (
        <button
          type="button"
          onClick={() =>
            speichern([
              ...liste,
              {
                label: t(
                  container.element_type === 'wizard'
                    ? 'editor.container.newStep'
                    : 'editor.container.newTab',
                  { n: liste.length + 1 }
                ),
                children: [],
                rest: {},
              },
            ])
          }
          className="flex w-full items-center justify-center gap-1 rounded border border-dashed border-edge px-2 py-1.5 text-xs text-content-muted hover:border-blue-400 hover:text-blue-600"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          {t(
            container.element_type === 'wizard'
              ? 'editor.container.addStep'
              : 'editor.container.addTab'
          )}
        </button>
      )}
    </div>
  );
}

function FachKarte({
  container,
  liste,
  index,
  form,
  elements,
  onLabel,
  onRest,
  onHoch,
  onRunter,
}: {
  container: EditorElement;
  liste: Fach[];
  index: number;
  form: 'liste' | 'einzeln';
  elements: EditorElement[];
  onLabel: (label: string) => void;
  /** The remaining attributes of the slot (for a tab `key`, `count` and `countTone`, ADR 0483/0484). */
  onRest: (rest: Record<string, unknown>) => void;
  onHoch: () => void;
  onRunter: () => void;
}) {
  const { t } = useTranslation();
  const fach = liste[index]!;
  const nachId = new Map(elements.map((e) => [e.id, e]));
  const store = useEditorStore.getState;
  // A slot with children asks where they go — orphans without a layout entry would be invisible.
  const [fragen, setFragen] = useState(false);
  const entfernen = (mode: 'loeschen' | 'seite') => {
    setFragen(false);
    store().removeFach(container.id, index, mode);
  };

  return (
    <div className="rounded border border-edge bg-surface" data-testid={`container-fach-${index}`}>
      {form === 'liste' && (
        <div className="flex items-center gap-1 border-b border-edge px-1.5 py-1">
          <input
            type="text"
            value={fach.label ?? ''}
            onChange={(e) => onLabel(e.target.value)}
            aria-label={t('editor.container.slotLabel')}
            className="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 text-xs font-medium text-content hover:border-edge focus:border-blue-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onHoch}
            disabled={index === 0}
            className={KNOPF}
            title={t('editor.container.slotUp')}
            aria-label={t('editor.container.slotUp')}
          >
            <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={onRunter}
            disabled={index === liste.length - 1}
            className={KNOPF}
            title={t('editor.container.slotDown')}
            aria-label={t('editor.container.slotDown')}
          >
            <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => (fach.children.length > 0 ? setFragen(true) : entfernen('seite'))}
            className={`${KNOPF} hover:text-red-600`}
            title={t('editor.container.removeSlot')}
            aria-label={t('editor.container.removeSlot')}
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      )}
      {container.element_type === 'tabs' && (
        <ReiterAngaben rest={fach.rest} position={index + 1} onRest={onRest} />
      )}
      {fragen && (
        <div className="space-y-1 border-b border-edge bg-amber-50 px-2 py-1.5 text-[11px] dark:bg-amber-950/30">
          <p className="text-content">
            {t('editor.container.removeSlotText', { count: fach.children.length })}
          </p>
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => entfernen('seite')}
              className="rounded bg-blue-600 px-2 py-0.5 text-white hover:bg-blue-700"
            >
              {t('editor.container.removeSlotKeep')}
            </button>
            <button
              type="button"
              onClick={() => entfernen('loeschen')}
              className="rounded bg-red-600 px-2 py-0.5 text-white hover:bg-red-700"
            >
              {t('editor.container.removeSlotDelete')}
            </button>
            <button
              type="button"
              onClick={() => setFragen(false)}
              className="rounded px-2 py-0.5 text-content-muted hover:bg-surface-muted"
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}
      <ul className="space-y-0.5 p-1">
        {fach.children.length === 0 && (
          <li className="px-1.5 py-1 text-[11px] text-content-muted">
            {t('editor.container.emptySlot')}
          </li>
        )}
        {fach.children.map((kindId, pos) => {
          const kind = nachId.get(kindId);
          return (
            <KindZeile
              key={kindId}
              kindId={kindId}
              kind={kind}
              container={container}
              liste={liste}
              fachIndex={index}
              pos={pos}
              anzahl={fach.children.length}
              onWaehlen={() => store().selectElement(kindId)}
            />
          );
        })}
      </ul>
      <HinzufuegenAuswahl container={container} fachIndex={index} elements={elements} />
    </div>
  );
}

/**
 * Key and counter of a tab (ADR 0483) — both sit in the tab's JSON next to `label` and
 * `children`. An empty key and "no counter" remove the key instead of saving `""`.
 */
function ReiterAngaben({
  rest,
  position,
  onRest,
}: {
  rest: Record<string, unknown>;
  position: number;
  onRest: (rest: Record<string, unknown>) => void;
}) {
  const { t } = useTranslation();
  const setze = (schluessel: 'key' | 'count' | 'countTone', wert: unknown) => {
    const ohne = Object.fromEntries(Object.entries(rest).filter(([k]) => k !== schluessel));
    onRest(wert === undefined ? ohne : { ...ohne, [schluessel]: wert });
  };
  const count = rest['count'];
  const art = count === true ? 'rows' : typeof count === 'string' ? 'value' : 'none';
  return (
    <div
      className="space-y-1 border-b border-edge px-1.5 py-1 text-[11px]"
      data-testid="reiter-angaben"
    >
      <label className="flex items-center gap-1">
        <span className="w-14 shrink-0 text-content-muted">{t('editor.container.tabKey')}</span>
        <input
          type="text"
          value={typeof rest['key'] === 'string' ? rest['key'] : ''}
          placeholder={String(position)}
          title={t('editor.container.tabKeyHint', { n: position })}
          onChange={(e) => setze('key', e.target.value.trim() === '' ? undefined : e.target.value)}
          className="min-w-0 flex-1 rounded border border-edge bg-transparent px-1 py-0.5 font-mono text-[11px] text-content focus:border-blue-400 focus:outline-none"
        />
      </label>
      <label className="flex items-center gap-1">
        <span className="w-14 shrink-0 text-content-muted">{t('editor.container.tabCount')}</span>
        <select
          value={art}
          onChange={(e) =>
            setze(
              'count',
              e.target.value === 'rows' ? true : e.target.value === 'value' ? '' : undefined
            )
          }
          className="min-w-0 flex-1 rounded border border-edge bg-transparent px-1 py-0.5 text-[11px] text-content"
        >
          <option value="none">{t('editor.container.tabCountNone')}</option>
          <option value="rows">{t('editor.container.tabCountRows')}</option>
          <option value="value">{t('editor.container.tabCountValue')}</option>
        </select>
      </label>
      {art === 'value' && (
        <input
          type="text"
          value={typeof count === 'string' ? count : ''}
          placeholder="${page.elements.kennzahlen.value.offen}"
          aria-label={t('editor.container.tabCountValueLabel')}
          onChange={(e) => setze('count', e.target.value)}
          className="w-full rounded border border-edge bg-transparent px-1 py-0.5 font-mono text-[11px] text-content focus:border-blue-400 focus:outline-none"
        />
      )}
      {art !== 'none' && (
        // Tone of the counter (ADR 0484) — colors it while it shows more than 0.
        <label className="flex items-center gap-1">
          <span className="w-14 shrink-0 text-content-muted">
            {t('editor.container.tabCountTone')}
          </span>
          <select
            data-testid="reiter-zaehler-ton"
            value={typeof rest['countTone'] === 'string' ? rest['countTone'] : ''}
            onChange={(e) => setze('countTone', e.target.value === '' ? undefined : e.target.value)}
            className="min-w-0 flex-1 rounded border border-edge bg-transparent px-1 py-0.5 text-[11px] text-content"
          >
            <option value="">{t('editor.container.tabCountToneNone')}</option>
            {(['kritisch', 'warnung', 'gut', 'info'] as const).map((ton) => (
              <option key={ton} value={ton}>
                {t(`elements.kachel.ton.${ton}`)}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

function KindZeile({
  kindId,
  kind,
  container,
  liste,
  fachIndex,
  pos,
  anzahl,
  onWaehlen,
}: {
  kindId: number;
  kind: EditorElement | undefined;
  container: EditorElement;
  liste: Fach[];
  fachIndex: number;
  pos: number;
  anzahl: number;
  onWaehlen: () => void;
}) {
  const { t } = useTranslation();
  const store = useEditorStore.getState;
  const verschiebe = (fach: number, index: number) =>
    store().placeInContainer(kindId, { containerId: container.id, fach, index });

  if (!kind) {
    return (
      <li className="flex items-center gap-1 rounded px-1.5 py-1 text-[11px] text-amber-600 dark:text-amber-400">
        <span className="flex-1">{t('editor.container.missingChild', { id: kindId })}</span>
      </li>
    );
  }
  const beschriftung = kachelBeschriftung(kind);
  const breite = slotSpanKurz(kind.config);
  return (
    <li
      className="group flex items-center gap-1 rounded px-1 py-0.5 hover:bg-surface-muted"
      data-testid={`container-kind-${kind.ref_name ?? kindId}`}
    >
      <button
        type="button"
        onClick={onWaehlen}
        title={t('editor.container.selectChild')}
        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
      >
        <span className="text-sm leading-none" aria-hidden="true">
          {elementIcon(kind.element_type)}
        </span>
        <span className="min-w-0 truncate text-xs text-content">
          {beschriftung ?? elementLabel(t, kind.element_type)}
        </span>
        {breite && (
          <span
            className="shrink-0 rounded bg-surface-muted px-1 text-[10px] text-content-muted"
            title={t('editor.slotSpan.title')}
          >
            {breite}
          </span>
        )}
        {kind.ref_name && (
          <span className="shrink-0 truncate font-mono text-[10px] text-content-muted">
            {kind.ref_name}
          </span>
        )}
      </button>
      <button
        type="button"
        onClick={() => verschiebe(fachIndex, pos - 1)}
        disabled={pos === 0}
        className={KNOPF}
        title={t('editor.container.childUp')}
        aria-label={t('editor.container.childUp')}
      >
        <ArrowUp className="h-3 w-3" aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={() => verschiebe(fachIndex, pos + 2)}
        disabled={pos === anzahl - 1}
        className={KNOPF}
        title={t('editor.container.childDown')}
        aria-label={t('editor.container.childDown')}
      >
        <ArrowDown className="h-3 w-3" aria-hidden="true" />
      </button>
      {liste.length > 1 && (
        <select
          value=""
          onChange={(e) => {
            const ziel = Number(e.target.value);
            if (!Number.isNaN(ziel)) verschiebe(ziel, liste[ziel]?.children.length ?? 0);
          }}
          aria-label={t('editor.container.moveTo')}
          title={t('editor.container.moveTo')}
          className="h-6 w-6 cursor-pointer appearance-none rounded bg-transparent text-center text-xs text-content-muted hover:bg-surface-muted"
        >
          <option value="">⇄</option>
          {liste.map((f, i) =>
            i === fachIndex ? null : (
              <option key={i} value={i}>
                {f.label || t('editor.container.slotN', { n: i + 1 })}
              </option>
            )
          )}
        </select>
      )}
      <button
        type="button"
        onClick={() => store().takeOutOfContainer(kindId)}
        className={KNOPF}
        title={t('editor.container.takeOut')}
        aria-label={t('editor.container.takeOut')}
      >
        <CornerLeftUp className="h-3 w-3" aria-hidden="true" />
      </button>
    </li>
  );
}

function HinzufuegenAuswahl({
  container,
  fachIndex,
  elements,
}: {
  container: EditorElement;
  fachIndex: number;
  elements: EditorElement[];
}) {
  const { t } = useTranslation();
  const kinder = alleKinder(elements);
  // Existing elements: everything that is not yet inside any container and forms no cycle.
  const vorhanden = elements.filter(
    (e) => !kinder.has(e.id) && darfHinein(elements, e.id, container.id)
  );
  const typen = getAllElements()
    .map((r) => ({ type: r.type, label: elementLabel(t, r.type) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const ende = faecher(container)[fachIndex]?.children.length ?? 0;
  const ziel = { containerId: container.id, fach: fachIndex, index: ende };

  return (
    <div className="border-t border-edge px-1.5 py-1">
      <select
        value=""
        onChange={(e) => {
          const [art, wert] = e.target.value.split(':');
          if (art === 'neu' && wert) useEditorStore.getState().addElementToContainer(wert, ziel);
          if (art === 'da' && wert) useEditorStore.getState().placeInContainer(Number(wert), ziel);
        }}
        aria-label={t('editor.container.addElement')}
        className="w-full cursor-pointer rounded bg-transparent px-0.5 py-0.5 text-xs text-blue-600 hover:bg-blue-50 dark:text-blue-400 dark:hover:bg-blue-950/40"
      >
        <option value="">＋ {t('editor.container.addElement')}</option>
        {vorhanden.length > 0 && (
          <optgroup label={t('editor.container.fromPage')}>
            {vorhanden.map((e) => (
              <option key={e.id} value={`da:${e.id}`}>
                {`${elementIcon(e.element_type)} ${kachelBeschriftung(e) ?? elementLabel(t, e.element_type)}${e.ref_name ? ` · ${e.ref_name}` : ''}`}
              </option>
            ))}
          </optgroup>
        )}
        <optgroup label={t('editor.container.newElement')}>
          {typen.map((r) => (
            <option key={r.type} value={`neu:${r.type}`}>
              {`${elementIcon(r.type)} ${r.label}`}
            </option>
          ))}
        </optgroup>
      </select>
    </div>
  );
}

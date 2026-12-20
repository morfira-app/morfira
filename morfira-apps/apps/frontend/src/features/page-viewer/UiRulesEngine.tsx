import { useCallback, useEffect, useRef, useState } from 'react';
import type { UiRule, RuleAction } from '@morfira/types';
import { useNavigate } from '@tanstack/react-router';
import { usePageContext } from '../page-context/use-page-context.js';
import type { PageEvents } from '../page-context/event-bus.js';
import { usePageValuesVersion } from '../page-context/use-element-value.js';
import { writeFlow } from '../page-context/flow-store.js';
import { useAuthStore } from '../../stores/auth-store.js';
import { useAnsichtStore } from '../../stores/ansicht-store.js';
import { useReloadContext } from './reload-context.js';
import { fokussiereElement } from './fokus.js';
import { springeZuAnker } from './seiten-anker.js';
import {
  evaluateConditions,
  matchesKeyCombo,
  rollenFuerRegeln,
  type RuleEvalEnv,
} from './ui-rule-eval.js';

interface Props {
  rules: UiRule[];
}

interface ModalState {
  title: string;
  content: string;
}

/** Cap for synchronous rule→emit_event→rule chains (bus emits are synchronous → recursion depth). */
const MAX_EVENT_CHAIN = 5;

/**
 * Evaluates UI rules and applies their actions. Rendered inside PageContextProvider so it can
 * read the context tree. Triggers (R1): `value_change`/`page_load` re-run on every value change;
 * `interval` polls; `data_loaded` and `form_submit` react to bus events; `keyboard` to key combos;
 * `custom_event` to named `custom` bus events (button/action/rule emit_event) — the event is
 * exposed to conditions via `$event.*` refs.
 */
export function UiRulesEngine({ rules }: Props) {
  const ctx = usePageContext();
  const { triggerReload, triggerReloadMany } = useReloadContext();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  // In the preview (ADR 0334) only the viewed app role counts — it is in `APP_ROLES`.
  const inVorschau = useAnsichtStore((st) => st.ansicht !== null);
  const [modal, setModal] = useState<ModalState | null>(null);

  // Re-evaluate when any element value (or flow) changes.
  usePageValuesVersion();

  // Latest row count per data element ref, kept current from the data-loaded bus event so the
  // `row_count` operator can answer "is this table empty?" without re-reading element internals.
  const rowCounts = useRef<Record<string, number>>({});
  useEffect(() => {
    return ctx.bus.on('element:data-loaded', ({ refName, rowCount }) => {
      rowCounts.current[refName] = rowCount;
    });
  }, [ctx.bus]);

  const buildEnv = useCallback(
    (event?: PageEvents['custom']): RuleEvalEnv => {
      const tree = ctx.getTree();
      const elements = tree.page.elements;
      const roles = rollenFuerRegeln(inVorschau ? [] : user?.roles, tree.user?.APP_ROLES);
      return {
        elements,
        roles,
        isAdmin: !inVorschau && (user?.isAdmin ?? false),
        rowCounts: rowCounts.current,
        ...(event ? { event } : {}),
      };
    },
    [ctx, user, inVorschau]
  );

  /** Evaluate one rule and apply all its actions (reversible ones both ways). */
  const runRule = useCallback(
    (rule: UiRule, event?: PageEvents['custom']): void => {
      const env = buildEnv(event);
      const matched = evaluateConditions(rule.conditions, env, rule.conditionLogic ?? 'AND');
      for (const action of rule.actions) {
        applyAction(
          action,
          matched,
          ctx,
          triggerReload,
          triggerReloadMany,
          navigate,
          env.elements,
          setModal,
          rule.name
        );
      }
      if (matched)
        ctx.bus.emit('ui-rule:triggered', { ruleName: rule.name, actions: rule.actions });
    },
    [buildEnv, ctx, triggerReload, triggerReloadMany, navigate]
  );

  // ── value_change / page_load: evaluate on every value change (no dep array on purpose) ──
  useEffect(() => {
    for (const rule of rules) {
      if (rule.trigger.type === 'value_change' || rule.trigger.type === 'page_load') runRule(rule);
    }
  });

  // ── interval: poll each interval-triggered rule ──
  useEffect(() => {
    const timers = rules
      .filter((r) => r.trigger.type === 'interval' && (r.trigger.interval ?? 0) > 0)
      .map((r) => window.setInterval(() => runRule(r), r.trigger.interval as number));
    return () => timers.forEach((id) => window.clearInterval(id));
  }, [rules, runRule]);

  // ── data_loaded: react to a data element finishing its load ──
  useEffect(() => {
    return ctx.bus.on('element:data-loaded', ({ refName }) => {
      for (const r of rules) {
        if (
          r.trigger.type === 'data_loaded' &&
          (!r.trigger.sourceRef || r.trigger.sourceRef === refName)
        )
          runRule(r);
      }
    });
  }, [ctx.bus, rules, runRule]);

  // ── form_submit: react to a form's apply ──
  useEffect(() => {
    return ctx.bus.on('element:form-submit', ({ refName }) => {
      for (const r of rules) {
        if (
          r.trigger.type === 'form_submit' &&
          (!r.trigger.sourceRef || r.trigger.sourceRef === refName)
        )
          runRule(r);
      }
    });
  }, [ctx.bus, rules, runRule]);

  // ── custom_event: react to named `custom` bus events (button/action/rule emit_event). Bus
  // emits are synchronous, so a rule chain (rule → emit_event → rule …) is plain recursion —
  // the depth counter cuts it at MAX_EVENT_CHAIN hops instead of overflowing the stack. ──
  const eventChainDepth = useRef(0);
  useEffect(() => {
    return ctx.bus.on('custom', (evt) => {
      const matching = rules.filter(
        (r) => r.trigger.type === 'custom_event' && r.trigger.eventName === evt.name
      );
      if (matching.length === 0) return;
      if (eventChainDepth.current >= MAX_EVENT_CHAIN) {
        console.warn(
          `UI-Rules: event chain aborted after ${MAX_EVENT_CHAIN} hops (event '${evt.name}')`
        );
        return;
      }
      eventChainDepth.current++;
      try {
        for (const r of matching) runRule(r, evt);
      } finally {
        eventChainDepth.current--;
      }
    });
  }, [ctx.bus, rules, runRule]);

  // ── keyboard: match a key combo on keydown ──
  useEffect(() => {
    const keyboardRules = rules.filter((r) => r.trigger.type === 'keyboard' && r.trigger.keyCombo);
    if (keyboardRules.length === 0) return;
    const handler = (e: KeyboardEvent): void => {
      for (const r of keyboardRules) {
        if (matchesKeyCombo(e, r.trigger.keyCombo as string)) {
          e.preventDefault();
          runRule(r);
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [rules, runRule]);

  if (!modal) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={() => setModal(null)}
    >
      <div
        className="max-w-lg w-full rounded-lg bg-white dark:bg-gray-800 p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-base font-semibold text-gray-800 dark:text-gray-100">
            {modal.title}
          </h3>
          <button
            type="button"
            className="text-gray-400 dark:text-gray-500 hover:text-gray-600 dark:hover:text-gray-300"
            onClick={() => setModal(null)}
          >
            ✕
          </button>
        </div>
        <p className="text-sm text-gray-700 dark:text-gray-200 whitespace-pre-wrap">
          {modal.content}
        </p>
      </div>
    </div>
  );
}

// ── Action application ────────────────────────────────────────────────────────

/**
 * Execute a rule action. Exported for the guard of ADR 0114: that `reload_data` also loads the
 * **named** element and `set_value` still only triggers its dependents is exactly
 * the distinction that was wrong here for years — it belongs checked, not believed.
 */
export function applyAction(
  action: RuleAction,
  matched: boolean,
  ctx: ReturnType<typeof usePageContext>,
  triggerReload: ReturnType<typeof useReloadContext>['triggerReload'],
  triggerReloadMany: ReturnType<typeof useReloadContext>['triggerReloadMany'],
  navigate: ReturnType<typeof useNavigate>,
  elements: Record<string, { value?: unknown }>,
  setModal: (m: ModalState | null) => void,
  /** The name of the triggering rule — it travels as the reason into the trace (ADR 0141). */
  ruleName?: string
): void {
  const elementValues = elements as Parameters<typeof triggerReload>[1];
  const grund = { kind: 'rule' as const, detail: ruleName ?? 'ui-rule' };

  switch (action.type) {
    // ── Reversible presentation overrides (applied on match, reverted otherwise) ──
    // `by` travels along: the element view should be able to say "hidden by rule X", not just
    // "hidden" (ADR 0142).
    case 'show':
      ctx.setOverride(action.targetRef, { hidden: !matched, by: grund.detail });
      break;
    case 'hide':
      ctx.setOverride(action.targetRef, { hidden: matched, by: grund.detail });
      break;
    case 'enable':
      ctx.setOverride(action.targetRef, { disabled: !matched });
      break;
    case 'disable':
      ctx.setOverride(action.targetRef, { disabled: matched });
      break;
    case 'set_class':
      ctx.setOverride(action.targetRef, {
        className: matched ? String(action.params?.['class'] ?? '') : '',
      });
      break;
    case 'set_style':
      ctx.setOverride(action.targetRef, {
        style: matched ? ((action.params?.['style'] as Record<string, string>) ?? {}) : {},
      });
      break;

    // ── One-shot side effects (only fire when the rule matches) ──
    case 'set_value': {
      if (!matched) break;
      ctx.register(action.targetRef, { value: action.params?.['value'], _type: 'set_by_rule' });
      triggerReload(action.targetRef, elementValues, grund);
      break;
    }
    case 'set_flow': {
      if (!matched) break;
      const key = String(action.params?.['key'] ?? action.targetRef);
      ctx.setFlow(key, String(action.params?.['value'] ?? ''));
      writeFlow(key, String(action.params?.['value'] ?? ''));
      break;
    }
    case 'set_param': {
      // set_param: cross-page passing rides the persistent flow scope.
      if (!matched) break;
      const key = String(action.params?.['param'] ?? action.params?.['key'] ?? action.targetRef);
      const value = String(action.params?.['value'] ?? '');
      ctx.setFlow(key, value);
      writeFlow(key, value);
      break;
    }
    case 'reload_data':
      // `triggerReloadMany`, not `triggerReload` (ADR 0114): the latter loads **only the
      // dependents** of the named ref — for an input field whose value changes, that is
      // right, for "reload this element" it was the wrong half. A rule with
      // `targetRef: treffer` therefore did nothing as long as nothing depended on `treffer`; one had
      // to name the search field instead — exactly backwards to the field name.
      if (matched) triggerReloadMany([action.targetRef], elementValues, grund);
      break;
    case 'navigate': {
      if (!matched) break;
      const target = action.params?.['url'];
      // Only an anchor (`#reiter=maengel`) stays on the page and selects e.g. a tab (ADR 0483).
      if (typeof target === 'string' && target.startsWith('#')) springeZuAnker(target);
      else if (typeof target === 'string') void navigate({ to: target });
      break;
    }
    case 'scroll_to': {
      if (!matched) break;
      const behavior = (action.params?.['behavior'] as ScrollBehavior) ?? 'smooth';
      const el = document.querySelector(`[data-ref="${action.targetRef}"]`);
      el?.scrollIntoView({ behavior, block: 'center' });
      break;
    }
    case 'focus': {
      // Set the cursor (ADR 0372) — the same helper as `focusRef` on the button.
      if (!matched) break;
      fokussiereElement(action.targetRef);
      break;
    }
    case 'open_modal': {
      if (!matched) break;
      setModal({
        title: String(action.params?.['title'] ?? ''),
        content: String(action.params?.['content'] ?? ''),
      });
      break;
    }
    case 'emit_event':
      if (matched) {
        const payload = action.params?.['payload'];
        ctx.bus.emit('custom', {
          name: String(action.params?.['event'] ?? action.targetRef),
          source: 'ui-rule',
          ...(payload !== undefined ? { payload } : {}),
        });
      }
      break;
  }
}

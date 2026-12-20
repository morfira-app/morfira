import { useEffect, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { usePageContext } from '../../page-context/use-page-context.js';
import { useResolvedTemplate } from '../../page-context/use-element-value.js';
import ConfirmDialog from '../../shared/ConfirmDialog.js';
import { PRIMAER_KNOPF, useAkzentStelle } from '../akzent.js';
import { executeElementAction, type ElementActionDef } from '../element-action.js';
import type { ElementProps } from '../registry.js';

interface ButtonConfig {
  label: string;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  /** Size (ADR 0296): `md` is the previous measure, `xl` at least 64 px tall (tablet, gloves). */
  size?: ButtonSize;
  /** Fills the width of its place in the grid (ADR 0296). */
  fullWidth?: boolean;
  // `params` (optional) are token-resolved (`${page.elements.x.value}` …) and passed through as action `params`
  // — so a button can feed a `run_action` with values from the page (e.g. a
  // wizard submit button). Without `params` the behavior stays unchanged.
  action: ElementActionDef & { params?: Record<string, string> };
  /** Confirmation prompt before the deed; title and text may carry tokens (`${page.elements.x.value}`). */
  confirm?: { title: string; text: string };
  disabled?: boolean;
  /** After a successful `run_action` reload these elements (ADR 0189). */
  reloadRefs?: string[] | string;
  /** After a successful `run_action` clear these input fields (ADR 0197). */
  clearRefs?: string[] | string;
  /** After a successful `run_action` put the cursor into this element (ADR 0372). */
  focusRef?: string;
  /** After a successful `run_action` go here — `${result.<var>.<pfad>}` from the run (ADR 0197). */
  successUrl?: string;
  /**
   * Element whose value travels along as payload — e.g. the record an editor shows, so that a
   * dialog opens with it via `prefillFromDialog` (ADR 0197). Without it nothing travels along.
   */
  payloadRef?: string;
}

const VARIANT: Record<string, string> = {
  // The app's accent color (ADR 0093) together with its contrast color — without an appearance the previous
  // blue. Since ADR 0475 the shared primary surface of all elements, in every generation.
  // Focus ring and edge per generation via `useAkzent` (ADR 0543) — generation 1 as before.
  primary: PRIMAER_KNOPF,
  secondary:
    'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-200 border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-700 focus:ring-gray-400',
  danger: 'bg-red-600 text-white hover:bg-red-700 focus:ring-red-500',
  ghost:
    'text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 focus:ring-gray-400',
};

export type ButtonSize = 'sm' | 'md' | 'lg' | 'xl';

/** Measures per size — `md` is exactly the previous `px-4 py-2 text-sm`. */
const SIZE: Record<ButtonSize, string> = {
  sm: 'px-3 py-1.5 text-xs',
  md: 'px-4 py-2 text-sm',
  lg: 'px-5 py-3 text-base min-h-12',
  xl: 'px-6 py-4 text-lg min-h-16',
};

/** The classes for size and width (pure, so the specification stays testable). */
export function buttonSizeClass(
  size: ButtonSize | undefined,
  fullWidth: boolean | undefined
): string {
  const maß = SIZE[size ?? 'md'] ?? SIZE.md;
  return fullWidth ? `${maß} w-full justify-center` : maß;
}

export default function ButtonElement({ element }: ElementProps) {
  const config = element.config as unknown as ButtonConfig;
  const navigate = useNavigate();
  const ctx = usePageContext();
  const [showConfirm, setShowConfirm] = useState(false);

  const label = useResolvedTemplate(config.label);
  const akzent = useAkzentStelle();
  const primaer =
    (config.variant ?? 'primary') === 'primary' || !VARIANT[config.variant ?? 'primary'];
  const variantClass = primaer
    ? `${PRIMAER_KNOPF} ${akzent('knopfFokus')} ${akzent('kante')}`
    : VARIANT[config.variant!]!;

  const execute = () => {
    const extraParams: Record<string, string> = {};
    for (const [k, v] of Object.entries(config.action.params ?? {}))
      extraParams[k] = ctx.resolve(v);
    // What happens after success is stated on the button (like `reloadRefs`, ADR 0189/0197) and travels with
    // the action. Before, only `reloadRefs` arrived — `clearRefs` and `successUrl` on the button never took effect.
    const action: ElementActionDef = {
      ...config.action,
      ...(config.reloadRefs ? { reloadRefs: config.reloadRefs } : {}),
      ...(config.clearRefs ? { clearRefs: config.clearRefs } : {}),
      ...(config.focusRef ? { focusRef: config.focusRef } : {}),
      ...(config.successUrl ? { successUrl: config.successUrl } : {}),
    };
    const payload = config.payloadRef
      ? ctx.getTree().page.elements[config.payloadRef]?.value
      : undefined;
    return executeElementAction(action, {
      ctx,
      navigate: (o) => navigate(o as never),
      ...(element.ref_name ? { source: element.ref_name } : {}),
      ...(Object.keys(extraParams).length > 0 ? { extraParams } : {}),
      ...(payload !== undefined ? { payload } : {}),
    });
  };

  const handleClick = () => {
    if (config.disabled) return;
    if (config.confirm) {
      setShowConfirm(true);
    } else {
      void execute();
    }
  };

  // Enter in an input field with `submitRef` onto this button (ADR 0197). Via a ref, so that
  // the subscriber is not re-registered on every render.
  const clickRef = useRef(handleClick);
  clickRef.current = handleClick;
  useEffect(() => {
    if (!element.ref_name) return;
    const own = element.ref_name;
    return ctx.bus.on('element:submit', ({ refName }) => {
      if (refName === own) clickRef.current();
    });
  }, [ctx, element.ref_name]);

  return (
    <>
      <button
        onClick={handleClick}
        disabled={config.disabled ?? false}
        className={[
          'inline-flex items-center rounded-lg font-medium',
          buttonSizeClass(config.size, config.fullWidth),
          'transition-colors focus:outline-none focus:ring-2 focus:ring-offset-1',
          'disabled:opacity-50 disabled:cursor-not-allowed',
          variantClass,
        ].join(' ')}
      >
        {label}
      </button>

      {showConfirm && config.confirm && (
        <ConfirmDialog
          title={ctx.resolve(config.confirm.title)}
          text={ctx.resolve(config.confirm.text)}
          onConfirm={() => {
            setShowConfirm(false);
            void execute();
          }}
          onCancel={() => setShowConfirm(false)}
        />
      )}
    </>
  );
}

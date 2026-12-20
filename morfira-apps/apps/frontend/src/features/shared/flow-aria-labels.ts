import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { AriaLabelConfig } from '@xyflow/react';

/**
 * The texts the diagram library (React Flow) writes into every canvas itself — button labels and
 * tooltips of the zoom controls, the mini map's title, the screen-reader hints on nodes and edges.
 * Its defaults are English (“Zoom In”, “Control Panel”), so a German canvas spoke English in
 * exactly the places a mouse-over shows (Mehrsprachigkeit AP12). Every `<ReactFlow>` takes
 * `ariaLabelConfig={useFlowAriaLabels()}`; the keys cover the library's whole config, so a new
 * control does not fall back to English unnoticed (guard: `flow-aria-labels.test.ts`).
 */
export function flowAriaLabels(t: TFunction): AriaLabelConfig {
  return {
    'node.a11yDescription.default': t('flowCanvas.nodeHint'),
    'node.a11yDescription.keyboardDisabled': t('flowCanvas.nodeHintKeyboard'),
    'node.a11yDescription.ariaLiveMessage': ({ direction, x, y }) =>
      t('flowCanvas.nodeMoved', { direction: t(`flowCanvas.direction.${direction}`), x, y }),
    'edge.a11yDescription.default': t('flowCanvas.edgeHint'),
    'controls.ariaLabel': t('flowCanvas.controls'),
    'controls.zoomIn.ariaLabel': t('flowCanvas.zoomIn'),
    'controls.zoomOut.ariaLabel': t('flowCanvas.zoomOut'),
    'controls.fitView.ariaLabel': t('flowCanvas.fitView'),
    'controls.interactive.ariaLabel': t('flowCanvas.interactive'),
    'minimap.ariaLabel': t('flowCanvas.minimap'),
    'handle.ariaLabel': t('flowCanvas.handle'),
  };
}

/** `flowAriaLabels` in the current language — stable until the language changes. */
export function useFlowAriaLabels(): AriaLabelConfig {
  // react-i18next hands out a new `t` when the language changes.
  const { t } = useTranslation();
  return useMemo(() => flowAriaLabels(t), [t]);
}

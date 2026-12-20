import type { TFunction } from 'i18next';

import type { DraftIssue } from './operation-draft.js';

/**
 * A finding of the operations editor as a sentence — translated from code and parts (`connectorOps.issue.*`),
 * with the field it belongs to (acceptance M4: before, only the field path was visible, the reason in
 * English in the tooltip). The schema's English message is only the fallback for a code without a translation.
 */
export function issueField(field: string, t: TFunction): string {
  const teile = field.split('.');
  if (teile[0] === 'params' && teile[1] !== undefined) {
    const nr = Number(teile[1]) + 1;
    const unter = teile[2]
      ? ` · ${t(`connectorOps.param.${teile[2]}`, { defaultValue: teile[2] })}`
      : '';
    return `${t('connectorOps.issueParam', { nr })}${unter}`;
  }
  const kopf = teile[0] ?? 'operation';
  return t(`connectorOps.fieldName.${kopf}`, { defaultValue: kopf });
}

export function issueText(i: DraftIssue, t: TFunction): string {
  // Effect and type as a label, not as an internal value (“löscht” (deletes) instead of “delete”, N7).
  const teile: Record<string, unknown> = { ...i.params };
  if (typeof teile['effect'] === 'string')
    teile['effect'] = t(`actions.step.connectorCall.effect.${teile['effect']}`, {
      defaultValue: teile['effect'],
    });
  if (typeof teile['type'] === 'string')
    teile['type'] = t(`connectorOps.type.${teile['type']}`, { defaultValue: teile['type'] });
  const satz = t(`connectorOps.issue.${i.code}`, { ...teile, defaultValue: '' });
  return satz === '' ? t('connectorOps.issue.invalid', { detail: i.detail }) : satz;
}

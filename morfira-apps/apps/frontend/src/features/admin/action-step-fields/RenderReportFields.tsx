import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import {
  Field,
  inputCls,
  monoCls,
  type ActionStepFieldsProps,
  type NamedOption,
} from './shared.js';

/** Fields of the `render_report` step (backend: `steps-report.ts`). */
export default function RenderReportFields({ step, appId, update }: ActionStepFieldsProps) {
  const { t } = useTranslation();
  const { data: reports } = useQuery({
    queryKey: ['admin-reports', appId],
    queryFn: () => api.get<{ data: NamedOption[] }>(`/api/admin/apps/${appId}/reports`),
    select: (r) => r.data,
  });

  return (
    <>
      <Field label={t('actions.step.report')}>
        <select
          value={step.reportId}
          onChange={(e) => update({ reportId: e.target.value })}
          className={inputCls}
        >
          <option value="">{t('actions.step.reportSelect')}</option>
          {(reports ?? []).map((r) => (
            <option key={r.id} value={String(r.id)}>
              {r.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('actions.step.filename')}>
        <input
          type="text"
          value={step.filename}
          onChange={(e) => update({ filename: e.target.value })}
          placeholder="report.pdf"
          className={monoCls}
        />
      </Field>
    </>
  );
}

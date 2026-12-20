import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../../lib/api-client.js';
import {
  Field,
  inputCls,
  monoCls,
  type NamedOption,
  type WorkflowStepFieldsProps,
} from './shared.js';

/** Fields of the `render_report` workflow step (extracted from WorkflowStepFields.tsx). */
export default function RenderReportFields({ step, apps, update }: WorkflowStepFieldsProps) {
  const { t } = useTranslation();
  const targetAppId = step.targetAppId ? Number(step.targetAppId) : null;
  const { data: reports } = useQuery({
    queryKey: ['admin-reports', targetAppId],
    queryFn: () => api.get<{ data: NamedOption[] }>(`/api/admin/apps/${targetAppId}/reports`),
    select: (r) => r.data,
    enabled: targetAppId !== null,
  });
  return (
    <>
      <div className="flex gap-2">
        <Field label={t('workflows.step.targetApp')} className="flex-1">
          <select
            value={step.targetAppId}
            onChange={(e) => update({ targetAppId: e.target.value, reportId: '' })}
            className={inputCls}
          >
            <option value="">{t('workflows.step.selectApp')}</option>
            {apps.map((a) => (
              <option key={a.id} value={String(a.id)}>
                {a.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('actions.step.report')} className="flex-1">
          <select
            value={step.reportId}
            onChange={(e) => update({ reportId: e.target.value })}
            disabled={targetAppId === null}
            className={`${inputCls} disabled:bg-gray-100 dark:disabled:bg-gray-700`}
          >
            <option value="">{t('actions.step.reportSelect')}</option>
            {reports?.map((r) => (
              <option key={r.id} value={String(r.id)}>
                {r.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="flex gap-2">
        <Field label={t('actions.step.filename')} className="flex-1">
          <input
            type="text"
            value={step.filename}
            onChange={(e) => update({ filename: e.target.value })}
            placeholder="report.pdf"
            className={monoCls}
          />
        </Field>
        <Field label={t('actions.step.resultKeyOptional')} className="flex-1">
          <input
            type="text"
            value={step.resultKey}
            onChange={(e) => update({ resultKey: e.target.value })}
            placeholder="pdf"
            className={monoCls}
          />
        </Field>
      </div>
    </>
  );
}

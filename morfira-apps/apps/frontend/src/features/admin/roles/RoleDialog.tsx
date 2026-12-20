import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { AppRole } from '@morfira/zod-schemas';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import AccountDialog from '../accounts/AccountDialog.js';
import type { AppRoleDef, PageRight } from './use-app-roles.js';

const LEVELS: AppRole[] = ['viewer', 'editor', 'admin'];

interface Props {
  appId: number;
  /** The role being changed — empty when creating. */
  role?: AppRoleDef;
  /** The app's pages (from the roles overview) — choice of start page, also for app managers. */
  seiten: readonly PageRight[];
  onDone: () => void;
  onClose: () => void;
}

/**
 * Create or change a role (ADR 0329). The name is the key (`role_is`,
 * `${user.APP_ROLES}`) and fixed after creation; label, level and start page (ADR 0330)
 * can be changed — for a base role the level is fixed.
 */
export default function RoleDialog({ appId, role, seiten, onDone, onClose }: Props) {
  const { t } = useTranslation();
  const [name, setName] = useState(role?.name ?? '');
  const [label, setLabel] = useState(role?.label ?? '');
  const [level, setLevel] = useState<AppRole>(role?.level ?? 'editor');
  const [startPage, setStartPage] = useState(role?.startPage ?? '');
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () =>
      role
        ? api.patch(`/api/apps/${appId}/rollen/${role.id}`, {
            label: label.trim() || null,
            ...(role.builtin ? {} : { level }),
            startPage: startPage || null,
          })
        : api.post(`/api/apps/${appId}/rollen`, {
            name: name.trim(),
            ...(label.trim() ? { label: label.trim() } : {}),
            level,
            ...(startPage ? { startPage } : {}),
          }),
    onSuccess: () => onDone(),
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const field =
    'w-full rounded-lg border border-edge-strong px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-60';

  return (
    <AccountDialog
      title={role ? t('roles.editRoleTitle', { name: role.name }) : t('roles.newRole')}
      submitLabel={save.isPending ? t('common.saving') : t('common.save')}
      submitting={save.isPending || (!role && !name.trim())}
      error={error}
      onSubmit={() => save.mutate()}
      onClose={onClose}
    >
      <label className="block text-sm text-content-strong">
        {t('roles.roleName')}
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value.toLowerCase())}
          disabled={!!role}
          placeholder="geselle"
          autoFocus={!role}
          data-testid="role-name"
          className={`mt-1 ${field}`}
        />
      </label>
      {!role && <p className="text-xs text-content-muted">{t('roles.roleNameHint')}</p>}
      <label className="block text-sm text-content-strong">
        {t('roles.roleLabel')}
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder={t('roles.roleLabelPlaceholder')}
          data-testid="role-label"
          className={`mt-1 ${field}`}
        />
      </label>
      <label className="block text-sm text-content-strong">
        {t('roles.roleLevel')}
        <select
          value={level}
          onChange={(e) => setLevel(e.target.value as AppRole)}
          disabled={role?.builtin}
          data-testid="role-level"
          className={`mt-1 ${field}`}
        >
          {LEVELS.map((l) => (
            <option key={l} value={l}>
              {t(`roles.level.${l}`)}
            </option>
          ))}
        </select>
      </label>
      <p className="text-xs text-content-muted">
        {role?.builtin ? t('roles.builtinHint') : t('roles.levelHint')}
      </p>
      <label className="block text-sm text-content-strong">
        {t('roles.startPage')}
        <select
          value={startPage}
          onChange={(e) => setStartPage(e.target.value)}
          data-testid="role-start-page"
          className={`mt-1 ${field}`}
        >
          <option value="">{t('roles.startPageDefault')}</option>
          {seiten
            .filter((p) => p.isActive)
            .map((p) => (
              <option key={p.id} value={p.slug}>
                {p.title || p.slug}
              </option>
            ))}
          {startPage && !seiten.some((p) => p.slug === startPage) && (
            <option value={startPage}>{startPage}</option>
          )}
        </select>
      </label>
      <p className="text-xs text-content-muted">{t('roles.startPageHint')}</p>
    </AccountDialog>
  );
}

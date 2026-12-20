import { useQuery } from '@tanstack/react-query';
import type { AppRole } from '@morfira/zod-schemas';

import { api } from '../../../lib/api-client.js';

/** A role of the app as `GET /api/apps/:appId/rollen` delivers it (ADR 0329). */
export interface AppRoleDef {
  id: number;
  name: string;
  label: string | null;
  level: AppRole;
  builtin: boolean;
  /** Page shortcut with which the app opens for this role (ADR 0330). */
  startPage: string | null;
  members: string[];
}

/** A person with their roles and the level that follows from them (the highest). */
export interface PersonRoles {
  username: string;
  roles: string[];
  level: AppRole;
}

/** A page in the permissions overview (ADR 0333). */
export interface PageRight {
  id: number;
  slug: string;
  title: string;
  parentId: number | null;
  sortOrder: number;
  isActive: boolean;
  showInMenu: boolean;
  /** Own setting (`meta.roles`); empty = the page itself says nothing. */
  roles: string[];
  /** What applies — own or inherited roles; `null` = every member. */
  wirksam: string[] | null;
  geerbtVon: string | null;
  /** Own write setting (`meta.writeRoles`, ADR 0335); empty = the page itself says nothing. */
  writeRoles: string[];
  /** Who writes — own or inherited roles; `null` = everyone who sees the page. */
  schreibWirksam: string[] | null;
  schreibGeerbtVon: string | null;
}

/** An element in the permissions overview (ADR 0336) — every active element of a page. */
export interface ElementRight {
  id: number;
  pageId: number;
  refName: string | null;
  elementType: string;
  title: string;
  /** Container the element sits in. */
  parentId: number | null;
  /** Own settings (`config.roles`/`config.writeRoles`). */
  roles: string[];
  writeRoles: string[];
  /** Own setting or one inherited from the container; `null` = like the page. */
  wirksam: string[] | null;
  schreibWirksam: string[] | null;
  geerbtVon: string | null;
  schreibGeerbtVon: string | null;
}

/** A hint about the page permission; the sentence is formed by `roles.hint.<code>`. */
export interface AccessHint {
  code: string;
  severity: 'warning' | 'info';
  page?: string;
  /** Element, when the hint concerns one (ADR 0336). */
  element?: string;
  role?: string;
  roles?: string[];
  /** The table, when the hint concerns its rows (ADR 0625). */
  collection?: string;
  /** The action, when the hint concerns one (ADR 0627). */
  action?: string;
  /** The workflow, when the hint concerns one (ADR 0629). */
  workflow?: string;
}

/** A table with a row rule in the overview of rights (ADR 0629). */
export interface RowRight {
  collection: string;
  rowAccess: {
    see: { own?: { field: string }; inherit?: { field: string }; roles?: string[] };
    change?: { own?: { field: string }; roles?: string[] };
  };
}

export interface AppRolesData {
  rollen: AppRoleDef[];
  personen: PersonRoles[];
  seiten: PageRight[];
  /** Missing on a backend from before ADR 0336. */
  elemente?: ElementRight[];
  hinweise: AccessHint[];
  /** Tables with a row rule (ADR 0629) — missing on a backend from before. */
  zeilen?: RowRight[];
}

export const appRolesKey = (appId: number | undefined) => ['app-roles', appId] as const;

export function useAppRoles(appId: number | undefined) {
  return useQuery({
    queryKey: appRolesKey(appId),
    queryFn: () => api.get<{ data: AppRolesData }>(`/api/apps/${appId}/rollen`),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });
}

/**
 * Display name of a role: the base roles translated (their name is the level), otherwise the
 * label or the name.
 */
export function roleLabel(
  role: Pick<AppRoleDef, 'name' | 'label' | 'builtin' | 'level'>,
  t: (key: string) => string
): string {
  if (role.label) return role.label;
  return role.builtin ? t(`roles.role.${role.level}`) : role.name;
}

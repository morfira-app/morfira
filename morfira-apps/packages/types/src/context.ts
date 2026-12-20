export interface SystemContext {
  LOCALE: string;
  CURRENT_DATE: string;
  CURRENT_TIME: string;
  CURRENT_DATETIME: string;
  CURRENT_YEAR: string;
  CURRENT_MONTH: string;
  CURRENT_DAY: string;
  CURRENT_TIMESTAMP: number;
  /** Convenience aliases (V2): `TODAY` = CURRENT_DATE, `NOW` = CURRENT_DATETIME, `USER` = current username. */
  TODAY: string;
  NOW: string;
  USER: string;
}

export interface UserContext {
  USERNAME: string;
  DISPLAY_NAME: string;
  USER_ID: number;
  DOMAIN: string;
  ROLES: string[];
  /**
   * The role-specific roles of the user in the running app (ADR 0329) — names like `meister`, `geselle`
   * or the base roles `viewer`/`editor`/`admin`. `ROLES`, by contrast, are the groups of the login
   * (IdP). Set by `applyAppVariables`; empty where there is no app context.
   */
  APP_ROLES?: string[];
  /**
   * "Ansehen als Rolle" (view as role) (ADR 0334): the role as which a manager is currently viewing the app.
   * Then it stands alone in `APP_ROLES`, and `ROLES` is empty.
   */
  ANSICHT_ALS?: string;
  /** “Ansehen als Person” (ADR 0629): the member of the role whose own rows the preview shows. */
  ANSICHT_PERSON?: string;
  /**
   * The record (`record_key`) of the logged-in person in the app's persons table (ADR 0393,
   * `meta.persons`). Missing if the app has none, the person is not in it or is not
   * unambiguous. Set by `applyAppVariables`.
   */
  RECORD?: string;
  IS_ADMIN: boolean;
  IS_SUPERADMIN: boolean;
}

export interface AppContext {
  APP_ID: number;
  APP_NAME: string;
  /**
   * Short name of the app in the address (`/<APP_SLUG>/<page>`). With it, jump targets carry the slug of the
   * app they run in instead of a hard-coded one — a bundle imported under another short name,
   * among others, otherwise jumped into nothing.
   */
  APP_SLUG?: string;
  [key: string]: unknown;
}

export interface ElementValue {
  value: unknown;
  _type: string;
  year?: number;
  month?: number;
  day?: number;
  /** Date-range bounds (date-range element). */
  from?: string;
  to?: string;
  label?: string;
  selectedRows?: unknown[];
  /** All currently loaded rows. With it, other elements can read the *stock*, not only the
   *  selection — e.g. the notebook editor for its `[[` suggestions. Set by the table (there `value`
   *  is the **selected** row) and since ADR 0117 by the element frame for every other
   *  element with a data source (there `value` is the **first** row). */
  rows?: unknown[];
  /** Computed cells under their Excel name (spreadsheet element, ADR 0049): cells.B7. */
  cells?: Record<string, unknown>;
  /** Free-form extra payload (e.g. file-upload metadata: size, type, dataUrl). */
  meta?: Record<string, unknown>;
}

export interface PageContext {
  PAGE_ID: number;
  PAGE_NAME: string;
  PAGE_SLUG: string;
  /**
   * The page is read-only for this user (ADR 0335, `meta.writeRoles`). Set by the
   * page load; the browser then starts no server action. The server draws the boundary.
   */
  NUR_LESEN?: boolean;
  elements: Record<string, ElementValue>;
}

export interface ParamsContext {
  [key: string]: string;
}

/**
 * Cross-page / cross-step state. Unlike `page` (reset on every page mount) the `flow`
 * scope persists for the duration of a session and is the channel for handing values
 * from a page to a later page or to a workflow step. Referenced as `${flow.KEY}`.
 */
export interface FlowContext {
  [key: string]: string;
}

export interface ContextTree {
  sys: SystemContext;
  user: UserContext;
  app: AppContext;
  page: PageContext;
  params: ParamsContext;
  flow: FlowContext;
  vars?: VarsContext;
}

/**
 * Transient, run-local variables of the Action-/Workflow-Engine. Unlike the other
 * scopes this is **not** part of a page render — it carries intermediate step results
 * (e.g. query rows under a `resultKey`) so later steps can reference them as
 * `${vars.KEY}`. Absent (`undefined`) during normal page rendering.
 */
export interface VarsContext {
  [key: string]: unknown;
}

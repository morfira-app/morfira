import type { LocalizableText } from './i18n.js';

export interface PageMeta {
  /** Page title; may carry an `$i18n` node per language (ADR 0026) — display it via `localizeValue`. */
  title: LocalizableText;
  description?: LocalizableText;
  icon?: string;
  pageType: 'standard' | 'dashboard' | 'form' | 'report';
  heading?: LocalizableText;
  headingVisible?: boolean;
  /** Whether the page appears in the navigation menu (missing/true = visible, false = by link only). */
  showInMenu?: boolean;
  /** End-user help of this page (Markdown) — set ⇒ entry in the help menu of the header bar (ADR 0364). */
  help?: LocalizableText;
  /** Collapse behavior in the menu; applies only to pages with subpages (missing = not collapsible). */
  collapseMode?: 'none' | 'collapsed' | 'expanded';
  /**
   * Counter on the menu entry (ADR 0192): ref name of an element **of this** page; what is counted are the
   * rows of its data source, in the user's context. `null` = removed in the editor.
   */
  navCount?: { element: string } | null;
  /**
   * This page accepts what one shares from the phone with Morfira (ADR 0193). `/teilen` redirects
   * here and passes `title`, `text` and `url` through as parameters.
   */
  shareTarget?: boolean;
  requiredParams?: string[];
  /**
   * Page permission (ADR 0330): roles that see the page. Missing/empty = like the parent page,
   * without a parent page all app members. App managers and global admins see every page.
   */
  roles?: string[];
  /**
   * Write permission (ADR 0335): roles that write through the page. Missing/empty = like the
   * parent page, without a parent page whoever sees it writes. Whoever sees but does not write only reads.
   */
  writeRoles?: string[];
  publicAccess?: boolean;
  tags?: string[];
}

export interface LayoutItem {
  elementId: number;
  x: number;
  y: number;
  w: number;
  h: number;
  minW?: number;
  minH?: number;
  maxW?: number;
  maxH?: number;
  static?: boolean;
  /** Reach to the right edge of the grid — independent of `w` and `gridCols` (ADR 0187). */
  fillX?: boolean;
  /**
   * Fill the available space downward (ADR 0187). `h` is then the **minimum height**.
   * `true` = share 1; a number weights several filling elements against each other.
   */
  fillY?: boolean | number;
  /**
   * Height by content (demo finding EL7): on a scrolling page the element grows with its
   * content — `h` is the minimum height, the upper limit `INHALT_MAX_PX`, beyond it it scrolls inside.
   * For lists one below the other; never together with `fillY`.
   */
  fitContent?: boolean;
}

export interface LayoutZone {
  id: string;
  label: string;
  itemIds: number[];
  mode: 'tabs' | 'accordion' | 'stacked';
}

export interface PageLayout {
  version: 3;
  gridCols: number;
  rowHeight: number;
  gap: number;
  items: LayoutItem[];
  zones?: LayoutZone[];
  /**
   * Height behavior of the page (ADR 0187). `scroll` (missing) = the page grows with its content,
   * filling elements keep their minimum height. `viewport` = "Arbeitsfläche" (workspace): the grid is
   * exactly as tall as the visible area, filling elements shrink instead of making the page scroll.
   */
  fit?: 'scroll' | 'viewport';
}

export interface RuleTrigger {
  type:
    | 'value_change'
    | 'page_load'
    | 'data_loaded'
    | 'click'
    | 'interval'
    | 'form_submit'
    | 'keyboard'
    | 'custom_event';
  sourceRef?: string;
  /** Polling period in milliseconds for the `interval` trigger. */
  interval?: number;
  /** Key combination for the `keyboard` trigger, e.g. "ctrl+s", "enter". */
  keyCombo?: string;
  /** Event name for the `custom_event` trigger — matches named `custom` bus events (emit_event). */
  eventName?: string;
}

export interface RuleCondition {
  sourceRef: string;
  operator:
    | '=='
    | '!='
    | '>'
    | '<'
    | 'in'
    | 'not_in'
    | 'empty'
    | 'not_empty'
    | 'contains'
    | 'matches_regex'
    | 'role_is'
    | 'row_count';
  value: unknown;
}

export interface RuleAction {
  type:
    | 'show'
    | 'hide'
    | 'enable'
    | 'disable'
    | 'set_style'
    | 'set_class'
    | 'set_value'
    | 'set_flow'
    | 'reload_data'
    | 'navigate'
    | 'emit_event'
    | 'scroll_to'
    | 'focus'
    | 'open_modal'
    | 'set_param';
  targetRef: string;
  params?: Record<string, unknown>;
}

export interface UiRule {
  name: string;
  trigger: RuleTrigger;
  conditions: RuleCondition[];
  conditionLogic?: 'AND' | 'OR';
  actions: RuleAction[];
}

import type { CSSProperties } from 'react';
import {
  appearanceColorScheme,
  appearanceToCssVars,
  resolveAppearance,
  resolveShell,
  shellTextur,
  FONT_FAMILY_RE,
  type ShellTextur,
  type Appearance,
} from '@morfira/builder-shared';

/**
 * Appearance on the shell wrapper (ADR 0007, extended by ADR 0091). Frontend adapter over
 * the pure resolver from `@morfira/builder-shared`: it computes the tokens, here they become
 * the React `style` object — the **deliberate, narrowly drawn exception** to the Tailwind-only
 * rule 19.
 *
 * Why the resolver no longer lives here: the agent path (`set_app_theme`) needs the same resolution
 * and later the design linter's contrast guard. Two copies of the same palette would be exactly the
 * drift that ADR 0087 already ended once for the builder helpers.
 *
 * Only values go into the style that the resolver **itself** has formed —
 * never free CSS from data.
 */

/** Backward-compatible name of the input shape (`application.meta.theme`). */
export type AppThemeInput = Appearance;

/**
 * The cascade as a finished style object: instance default → app deviation → CSS variables.
 *
 * `scheme` is the **currently active** color scheme, not the configured wish: an inline value
 * cannot carry a `.dark` variant, so the caller passes in the actual state and the
 * user's choice stays the boss (`theme-store`).
 *
 * Empty object if nothing is set — then the defaults from `index.css` apply, and the
 * app renders exactly as without appearance.
 */
export function appearanceStyle(
  instance: Appearance | undefined | null,
  app: Appearance | undefined | null,
  scheme: 'light' | 'dark'
): CSSProperties {
  const resolved = resolveAppearance(instance ?? undefined, app ?? undefined);
  return appearanceToCssVars(resolved, scheme) as CSSProperties;
}

/**
 * Colors of the shell from the **instance** default alone (ADR 0538, 0539): menu style and color
 * setting from `ui.appearance.shell`, resolved by `resolveShell`. The app deliberately does not
 * flow in — otherwise the menu would jump on an app switch. Without a setting the default of new
 * installations applies (“Getönt” (tinted), Morfira); “Klassisch” (classic) without an accent
 * yields an empty object, then the grays from `index.css` apply. Here too only values the resolver
 * formed itself travel, never free CSS.
 */
export function shellStyle(
  instance: Appearance | undefined | null,
  scheme: 'light' | 'dark'
): CSSProperties {
  return resolveShell(instance ?? undefined, scheme).vars as CSSProperties;
}

/** The texture of the menu column (ADR 0541) for `data-shell-textur` on the wrapper — rules in `index.css`. */
export function shellTexturVon(instance: Appearance | undefined | null): ShellTextur {
  return shellTextur(instance ?? undefined);
}

/** Validated font-family value (or null) — guards against CSS injection from data. */
export function safeFontFamily(theme: AppThemeInput | undefined): string | null {
  const font = theme?.fontFamily?.trim();
  if (!font || !FONT_FAMILY_RE.test(font)) return null;
  return font;
}

/** The desired initial color scheme of the cascade (default suggestion, see theme-store). */
export function cascadeColorScheme(
  instance: Appearance | undefined | null,
  app: Appearance | undefined | null
): 'light' | 'dark' | null {
  return appearanceColorScheme(resolveAppearance(instance ?? undefined, app ?? undefined));
}

/** Only http(s) and data:image URLs are allowed as a logo source (same line as ImageElement). */
export function safeLogoSrc(url: string | undefined | null): string | null {
  const u = url?.trim();
  if (!u) return null;
  if (/^https?:\/\//i.test(u) || /^data:image\//i.test(u)) return u;
  return null;
}

/** Per-app logo from the theme object (delegates to `safeLogoSrc`). */
export function safeLogoUrl(theme: AppThemeInput | undefined): string | null {
  return safeLogoSrc(theme?.logoUrl);
}

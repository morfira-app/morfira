/**
 * The curated palettes for the agent path (`set_app_theme`). Since ADR 0091 they are **no longer a
 * list of their own** but a view onto the one set in `@morfira/builder-shared` — the same presets
 * the appearance editor and the cascade use.
 *
 * Why that was worth the effort: two maintained palette lists would be exactly the drift for which
 * ADR 0087 once already merged the builder helpers. An app to which the agent gives "corporate-blue"
 * must show the same as one in which a person picks the same preset.
 */
export {
  APPEARANCE_PRESETS as THEME_PRESETS,
  findAppearancePreset as findThemePreset,
  type AppearancePreset as ThemePreset,
} from '@morfira/builder-shared';

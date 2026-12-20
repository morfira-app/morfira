/**
 * The types of the part of `js-yaml` (4.3.2, MIT) that the backend uses — the index for
 * API descriptions (ADR 0444). The package ships no types; `@types/js-yaml` would be a second
 * dependency for four lines.
 */
declare module 'js-yaml' {
  export interface LoadOptions {
    /** JSON types only (no timestamps, no binary data, no custom tags). */
    schema?: unknown;
    /** Duplicate keys overwrite instead of failing (like `JSON.parse`). */
    json?: boolean;
    filename?: string;
  }
  export const JSON_SCHEMA: unknown;
  export function load(text: string, options?: LoadOptions): unknown;
  export class YAMLException extends Error {}
}

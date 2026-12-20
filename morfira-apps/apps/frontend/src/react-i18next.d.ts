import 'react-i18next';
import type de from './locales/de.json';

// Augment react-i18next with our resource shape for key autocomplete and
// type-safety (Coding-Regel 6: no `any`). The `de` bundle is the source of truth.
declare module 'react-i18next' {
  interface CustomTypeOptions {
    defaultNS: 'translation';
    resources: {
      translation: typeof de;
    };
  }
}

// @ts-check
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';

const REACT_MARKDOWN_RESTRICTION = {
  name: 'react-markdown',
  message:
    'Text eines Sprachmodells über features/shared/AiMarkdown anzeigen (ADR 0599) — react-markdown nur dort und für verfassten Inhalt (Ausnahmeliste in eslint.config.js).',
};

export default tseslint.config(
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  // Accessibility (ADR 0622): the recommended rules of `jsx-a11y` for everything the frontend
  // renders. What existed when the rules came is frozen in `apps/frontend/eslint-suppressions.json`
  // (ESLint's own suppressions: per file and rule a count) — a new finding fails, a fixed one has to
  // be taken out of the file (`pnpm --filter @morfira/frontend lint:prune`). The list only shrinks.
  {
    files: ['apps/frontend/src/**/*.tsx'],
    ignores: ['apps/frontend/src/**/__tests__/**', 'apps/frontend/src/**/*.test.tsx'],
    plugins: jsxA11y.flatConfigs.recommended.plugins,
    rules: jsxA11y.flatConfigs.recommended.rules,
  },
  // Guard (ADR 0599): the text of a language model is shown through `features/shared/AiMarkdown`,
  // never raw and never with a renderer of its own. `react-markdown` is reserved for that component
  // and for authored content (help, Markdown/text elements, notes), listed below.
  {
    files: ['apps/frontend/src/**/*.{ts,tsx}'],
    ignores: ['apps/frontend/src/**/__tests__/**', 'apps/frontend/src/**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { paths: [REACT_MARKDOWN_RESTRICTION] }],
    },
  },
  {
    files: [
      'apps/frontend/src/features/shared/AiMarkdown.tsx',
      'apps/frontend/src/features/help/help-markdown.tsx',
      'apps/frontend/src/features/elements/markdown/MarkdownElement.tsx',
      'apps/frontend/src/features/elements/text/TextElement.tsx',
      'apps/frontend/src/features/elements/note-editor/MarkdownPreview.tsx',
      'apps/frontend/src/features/elements/knowledge-context/KnowledgeContextElement.tsx',
      'apps/frontend/src/features/elements/notebook/note-output.tsx',
    ],
    rules: {
      'no-restricted-imports': 'off',
    },
  },
  // Guard (rule 18 / ADR 0025): page-viewer never imports from page-editor. A later block replaces
  // the rule of an earlier one, so the `react-markdown` restriction is repeated here.
  {
    files: ['apps/frontend/src/features/page-viewer/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [REACT_MARKDOWN_RESTRICTION],
          patterns: [
            {
              group: ['**/page-editor/**'],
              message:
                'Editor/Viewer-Isolation (ADR 0025, Regel 18): page-viewer importiert nie aus page-editor.',
            },
          ],
        },
      ],
    },
  },
  // Guard (env seam / anti-pattern list): no scattered process.env access in the backend —
  // core config via config.ts, secrets via resolveSecret (rule 15e). Tests are exempt
  // (they switch NODE_ENV/provider env at runtime — documented convention).
  {
    files: ['apps/backend/src/**/*.ts'],
    ignores: ['apps/backend/src/**/__tests__/**', 'apps/backend/src/**/*.test.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        {
          object: 'process',
          property: 'env',
          message:
            'Kern-Config über config.ts (Env-Seam), Geheimnisse über resolveSecret (Regel 15e) — kein verstreuter process.env-Zugriff.',
        },
      ],
    },
  },
  // Tolerance list (ratchet — may only shrink): the env seam itself (config.ts,
  // secrets/crypto.ts, secrets/providers/env.ts), the documented NODE_ENV live reads
  // (app.ts, auth/providers/local.ts, …) as well as the existing data with direct provider env
  // (to be dismantled: one Zod-parsed config object per provider, analogous to loadConfig).
  {
    files: [
      'apps/backend/src/app.ts',
      'apps/backend/src/config.ts',
      'apps/backend/src/index.ts',
      'apps/backend/src/routes/auth.ts',
      'apps/backend/src/services/actions/url-guard.ts',
      'apps/backend/src/services/ai/document-extract.ts',
      'apps/backend/src/services/auth/providers/ldap.ts',
      'apps/backend/src/services/auth/providers/local.ts',
      'apps/backend/src/services/auth/providers/oidc.ts',
      'apps/backend/src/services/auth/registry.ts',
      'apps/backend/src/services/secrets/crypto.ts',
      'apps/backend/src/services/secrets/providers/db.ts',
      'apps/backend/src/services/secrets/providers/env.ts',
      'apps/backend/src/services/storage/providers/local.ts',
      'apps/backend/src/services/storage/providers/s3.ts',
      'apps/backend/src/services/storage/registry.ts',
    ],
    rules: {
      'no-restricted-properties': 'off',
    },
  },
  {
    ignores: ['**/dist/**', '**/node_modules/**', '**/*.js'],
  }
);

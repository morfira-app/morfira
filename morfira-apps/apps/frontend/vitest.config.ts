import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Since vitest 4 the default no longer excludes `dist/` — without this line the
    // compiled copies of the tests would run a second time (and against stale builds).
    exclude: [...configDefaults.exclude, '**/dist/**'],
    environment: 'jsdom',
    passWithNoTests: true,
  },
});

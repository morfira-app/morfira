import type { Page } from "@playwright/test";

/**
 * Shared helpers of the K1 browser channel.
 *
 * The login used to be a copy in **every** spec file (22×) and waited for “Abmelden” (log out)
 * to become visible. That was once true; today the log-out button sits in the `UserInfoModal` — so behind
 * a click. All 22 specs therefore ran into the same timeout; it was never noticed because the
 * harness was not run at all (see the `validation/.gitignore` history).
 *
 * One helper in one place: if the login changes again, this is exactly where to adjust.
 */

/** Credentials of the dev login in the bundle (bootstrap.sh creates the admin this way). */
const USER = process.env.E2E_USER ?? "admin";
const PASS = process.env.E2E_PASS ?? process.env.DEV_LOGIN_PASSWORD ?? "";

/**
 * The account button of the shell. Since ADR 0194 it appears **twice** in the DOM (in the phone's “Mehr” (More)
 * panel and in the row from `md` up), exactly one is visible per width — a locator without `:visible`
 * hit both and failed in strict mode before a single test ran.
 */
function accountButton(page: Page) {
  return page.locator(
    'button[title="Mein Konto"]:visible, button[title="My account"]:visible',
  );
}

/**
 * Logs in and waits until the shell is really up.
 *
 * The signal is the account button of the shell (`title` = “Mein Konto”/“My account” — the harness enforces
 * no locale, so the UI may be English). It exists only once `user` is set, that is
 * after a successful login.
 *
 * Deliberately **not** additionally waiting for `input[type="password"]` to disappear: the
 * locator hits several fields as soon as a target page renders one itself (e.g. the
 * API key page of the console). `waitFor('detached')` is not reliable on a multiple match
 * — the test would then fail in the login instead of in its own subject.
 */
export async function login(page: Page): Promise<void> {
  await page.goto("/", { waitUntil: "domcontentloaded" });

  // Normal case since `global-setup.ts`: the session comes from the `storageState`, the call is then
  // just a hit on the start page. The helper stays anyway — it keeps the specs
  // runnable if someone starts one individually without the global setup, and it is the place where
  // an expired state gets noticed instead of in an arbitrary test.
  if (
    await accountButton(page)
      .first()
      .isVisible()
      .catch(() => false)
  ) {
    return;
  }

  await page.locator('input[type="text"]').first().fill(USER);
  await page.locator('input[type="password"]').first().fill(PASS);
  await page.getByRole("button", { name: /anmelden|sign in/i }).click();

  // 45 s instead of 15 s: every test logs in individually — with ten tests that is ten times against a
  // bundle that has only just been built (cold caches, Vite assets, Core startup). In three runs
  // in a row exactly one test ran into this timeout, a different one each time: a load symptom,
  // not a finding. Cleaner would be a reused `storageState` (log in once instead of ten times)
  // — that is a rebuild of the harness of its own; the generous timeout is the small solution for it.
  await accountButton(page).first().waitFor({ timeout: 45_000 });
}

/**
 * Table of a collection (`"<db_schema>"."<collection>"`) for check queries — since app schemas
 * phase 3 (Apps ADR 0211) every collection is a table of its own. Without `collection`, the only
 * collection of the app. The same rule as `validation/lib/collection-table.mjs`.
 */
export function collectionTable(db: (sql: string) => string, appId: string | number, collection?: string): string {
  const ident = (s: string) => `"${s.replaceAll('"', '""')}"`;
  const schema = db(`SELECT db_schema FROM app.application WHERE id = ${Number(appId)}`);
  if (!schema) throw new Error(`collectionTable: App ${appId} hat kein db_schema`);
  let name = collection;
  if (!name) {
    const all = db(
      `SELECT string_agg(collection, ',' ORDER BY collection) FROM app.application_record_schema WHERE app_id = ${Number(appId)}`
    );
    const list = all ? all.split(',') : [];
    if (list.length !== 1) {
      throw new Error(`collectionTable: App ${appId} hat ${list.length} Collections (${all}) — bitte Collection angeben`);
    }
    name = list[0]!;
  }
  return `${ident(schema)}.${ident(name)}`;
}

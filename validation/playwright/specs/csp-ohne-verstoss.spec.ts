import { test, expect } from "@playwright/test";
import { login } from "../helpers.js";

// The shipped build carries a strict CSP (`style-src 'self'`, Apps ADR 0096). The measurement for it
// (spike V6) ran over seven pages without an editor — and overlooked that CodeMirror attaches its styles as a
// `<style>` that the CSP blocks. On the instance the note editor therefore stood there without
// any rule of its own (2026-10-02, Apps ADR 0195).
//
// This guard opens a page with a code editor in the **shipped** bundle (only there does the
// CSP from `nginx.conf` apply) and demands: not a single `securitypolicyviolation`, and the editor is
// actually styled: CodeMirror's base rule makes `.cm-editor` a flex column — without its
// styles it is an ordinary block, and the line numbers sit above the text.

const APPS = process.env.APPS_URL ?? "http://localhost:8081";

test("Seite mit Code-Editor läuft unter der CSP ohne Verstoß", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener("securitypolicyviolation", (e) => {
      w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`);
    });
  });
  await login(page);
  // The DB console carries an SQL editor and needs no prebuilt app — it sits without an app in
  // the address (Apps ADR 0434).
  await page.goto(`${APPS}/admin-global/operations?tab=diagnose`, {
    waitUntil: "domcontentloaded",
  });
  const editor = page.locator(".cm-editor").first();
  await expect(editor).toBeVisible({ timeout: 20_000 });

  const editorDisplay = await editor.evaluate(
    (el) => getComputedStyle(el).display,
  );
  expect(
    editorDisplay,
    "CodeMirror ohne seine Stile — die CSP hat sie blockiert",
  ).toBe("flex");

  const violations = await page.evaluate(
    () => (window as unknown as { __csp: string[] }).__csp,
  );
  expect(violations).toEqual([]);
});

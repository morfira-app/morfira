import axe from 'axe-core';

/**
 * The automatic accessibility check for component tests (ADR 0622): `axe-core` against what a test
 * has rendered.
 *
 * **What it can see in jsdom** — names of buttons, links and inputs, labels, roles and ARIA
 * attributes that fit together, lists and tables built correctly, duplicate ids.
 *
 * **What it cannot see, and what is therefore switched off:**
 * - `color-contrast` — jsdom has no layout and no computed colors. Contrast is held by the guards of
 *   the theme colors (ADR 0540/0091), not here.
 * - the rules about a whole page (`region`, `landmark-one-main`, `page-has-heading-one`,
 *   `document-title`, `html-has-lang`, `bypass`) — a test renders a part, not the page.
 *
 * No finding here does not mean “accessible”: nobody has used a screen reader, and keyboard
 * operation is not checked by this at all.
 */
const NOT_IN_A_COMPONENT_TEST = [
  'color-contrast',
  'region',
  'landmark-one-main',
  'page-has-heading-one',
  'document-title',
  'html-has-lang',
  'bypass',
];

/** The findings, one line each: rule, place, what is wrong. Empty = nothing found. */
export async function a11yFindings(node: Element): Promise<string[]> {
  // axe only looks at what is in the document.
  if (!node.isConnected) document.body.appendChild(node);
  const result = await axe.run(node, {
    rules: Object.fromEntries(NOT_IN_A_COMPONENT_TEST.map((id) => [id, { enabled: false }])),
    resultTypes: ['violations'],
  });
  return result.violations.flatMap((v) =>
    v.nodes.map((n) => `${v.id}: ${n.target.join(' ')} — ${v.help}`)
  );
}

// Prints the token texts of a TS/JS file, one per line, without comments and whitespace.
// Walks the parsed tree, so template literals, regex literals and JSX are tokenized correctly.
// Usage: node comment-diff-ts.mjs <typescript-module-dir> <file>  (source read from stdin)
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const [, , tsDir, fileName] = process.argv;
const ts = createRequire(tsDir + '/')('typescript');
const src = readFileSync(0, 'utf8');
const kind = fileName.endsWith('.tsx')
  ? ts.ScriptKind.TSX
  : fileName.endsWith('.ts')
    ? ts.ScriptKind.TS
    : fileName.endsWith('.jsx')
      ? ts.ScriptKind.JSX
      : ts.ScriptKind.JS;
const sf = ts.createSourceFile(fileName, src, ts.ScriptTarget.Latest, true, kind);
const out = [];
// JSDoc comments are attached to nodes as children (kind JSDoc*); they are comments, not code.
const isJsDoc = (n) => n.kind >= ts.SyntaxKind.FirstJSDocNode && n.kind <= ts.SyntaxKind.LastJSDocNode;
const walk = (node) => {
  if (isJsDoc(node)) return;
  const children = node.getChildren(sf);
  if (children.length === 0) {
    if (node.kind !== ts.SyntaxKind.EndOfFileToken) out.push(`${node.kind}\t${node.getText(sf)}`);
    return;
  }
  for (const c of children) walk(c);
};
walk(sf);
// Parse errors would make "equal" meaningless.
const diags = sf.parseDiagnostics ?? [];
if (diags.length) {
  process.stderr.write(`parse errors: ${diags.length}\n`);
  process.exit(2);
}
process.stdout.write(out.join('\n'));

import type { DiffLine } from './diff.js';

const ROW_CLS: Record<DiffLine['type'], string> = {
  add: 'bg-green-50 dark:bg-green-950/40 text-green-800 dark:text-green-300',
  del: 'bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-300',
  same: 'text-gray-600 dark:text-gray-400',
};
const GUTTER: Record<DiffLine['type'], string> = { add: '+', del: '-', same: ' ' };

/** The lines of a comparison — shared by the `diff` element and the AI help in the editor. */
export default function DiffLines({ lines }: { lines: DiffLine[] }) {
  return (
    <pre className="px-0 py-1 text-xs font-mono leading-5">
      {lines.map((l, i) => (
        <div key={i} className={`flex ${ROW_CLS[l.type]}`}>
          <span className="w-5 shrink-0 select-none text-center opacity-60">{GUTTER[l.type]}</span>
          <span className="whitespace-pre-wrap break-words">{l.text}</span>
        </div>
      ))}
    </pre>
  );
}

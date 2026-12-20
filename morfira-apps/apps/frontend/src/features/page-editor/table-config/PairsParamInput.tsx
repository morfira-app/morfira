import { useEffect, useState } from 'react';
import { INPUT_CLS, Labeled } from './action-fields.js';
import { formatPairs, parsePairs } from './param-pairs.js';

/**
 * Multi-line field for value→text pairs. It is applied on leaving, not on every keystroke —
 * otherwise the parser would split up a half-typed line, and the field would jump under the cursor.
 */
export default function PairsParamInput({
  label,
  hint,
  placeholder,
  value,
  onCommit,
}: {
  label: string;
  hint: string;
  /** Example of a line, in the person's language (`value = …`). */
  placeholder: string;
  value: unknown;
  onCommit: (pairs: Record<string, string>) => void;
}) {
  const [entwurf, setEntwurf] = useState(() => formatPairs(value));
  useEffect(() => setEntwurf(formatPairs(value)), [value]);
  return (
    <Labeled label={label}>
      <textarea
        rows={3}
        value={entwurf}
        onChange={(e) => setEntwurf(e.target.value)}
        onBlur={() => onCommit(parsePairs(entwurf))}
        placeholder={placeholder}
        className={`${INPUT_CLS} font-mono`}
      />
      {hint && <p className="mt-0.5 text-[10px] text-gray-400 dark:text-gray-500">{hint}</p>}
    </Labeled>
  );
}

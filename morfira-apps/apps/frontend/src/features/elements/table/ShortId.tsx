import { useState } from 'react';
import { copyToClipboard } from '../../../lib/clipboard.js';

/**
 * A shortened identifier with a way to the full one (O9).
 *
 * UUIDs fill a column without saying anything: the first characters suffice to recognize one,
 * to pass it on you need all of them. The click puts the **full** identifier on the clipboard
 * and confirms it briefly — without feedback nobody would know whether something happened.
 *
 * `copyToClipboard` instead of `navigator.clipboard`: the clipboard is a secure-context API
 * and is missing on the internal network without HTTPS (rule 30a); the helper reports whether it worked.
 */
export default function ShortId({ value, laenge }: { value: string; laenge: number }) {
  const [kopiert, setKopiert] = useState(false);
  const kurz = value.length > laenge ? `${value.slice(0, laenge)}…` : value;

  return (
    <button
      type="button"
      title={value}
      onClick={async (e) => {
        e.stopPropagation(); // do not select the row at the same time
        if (await copyToClipboard(value)) {
          setKopiert(true);
          setTimeout(() => setKopiert(false), 1200);
        }
      }}
      className="font-mono text-xs text-content-muted hover:text-content underline decoration-dotted underline-offset-2"
    >
      {kopiert ? '✓' : kurz}
    </button>
  );
}

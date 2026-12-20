import type { NotebookSectionColor } from '@morfira/zod-schemas';
import { parseIconValue, renderIcon } from '../../icons/index.js';

/**
 * Colors and icons in the notebook (ADR 0529). The palette is curated (keys from
 * `NOTEBOOK_SECTION_COLORS`): per tone a pair for light and dark, so that a section stays
 * readable in both schemes — a free color value would almost always be too weak in one of the two.
 */
export const FARBE: Record<NotebookSectionColor, { text: string; punkt: string }> = {
  rot: { text: 'text-red-600 dark:text-red-400', punkt: 'bg-red-500 dark:bg-red-400' },
  orange: {
    text: 'text-orange-600 dark:text-orange-400',
    punkt: 'bg-orange-500 dark:bg-orange-400',
  },
  gelb: { text: 'text-amber-600 dark:text-amber-300', punkt: 'bg-amber-400 dark:bg-amber-300' },
  gruen: {
    text: 'text-emerald-600 dark:text-emerald-400',
    punkt: 'bg-emerald-500 dark:bg-emerald-400',
  },
  tuerkis: { text: 'text-teal-600 dark:text-teal-300', punkt: 'bg-teal-500 dark:bg-teal-300' },
  // `sky` instead of Tailwind's blue: that is the default accent (links, main buttons) — a blue
  // section would otherwise look like a link (guard `akzent-ohne-blau.test.ts`, ADR 0475).
  blau: { text: 'text-sky-600 dark:text-sky-400', punkt: 'bg-sky-500 dark:bg-sky-400' },
  violett: {
    text: 'text-violet-600 dark:text-violet-400',
    punkt: 'bg-violet-500 dark:bg-violet-400',
  },
  pink: { text: 'text-pink-600 dark:text-pink-400', punkt: 'bg-pink-500 dark:bg-pink-400' },
  grau: { text: 'text-gray-500 dark:text-gray-400', punkt: 'bg-gray-400 dark:bg-gray-500' },
};

/** Emojis for quick choice — organizing, work, people, places, things. */
export const SCHNELLE_ICONS = [
  '📁',
  '📒',
  '📌',
  '⭐',
  '✅',
  '💡',
  '📅',
  '📊',
  '💰',
  '🧾',
  '📞',
  '✉️',
  '👥',
  '🤝',
  '🏠',
  '🏢',
  '🚚',
  '🔧',
  '⚙️',
  '🔒',
  '📚',
  '🎯',
  '❗',
  '🗂️',
] as const;

/**
 * An icon from the registry (`<set>:<name>`) or an emoji; without an icon but with a color, a dot.
 * `null` if there is nothing to show — the row then stays as it was.
 */
export function NotizZeichen({
  icon,
  color,
}: {
  icon?: string | null | undefined;
  color?: NotebookSectionColor | null | undefined;
}) {
  const farbe = color ? FARBE[color] : null;
  if (icon) {
    const ausSet = parseIconValue(icon) ? renderIcon(icon, 'h-4 w-4') : null;
    return (
      <span
        aria-hidden="true"
        data-testid="notebook-icon"
        className={`flex h-4 w-4 shrink-0 items-center justify-center text-sm leading-none ${farbe?.text ?? ''}`}
      >
        {ausSet ?? icon}
      </span>
    );
  }
  if (farbe)
    return (
      <span
        aria-hidden="true"
        data-testid="notebook-color-dot"
        className={`mx-1 h-2 w-2 shrink-0 rounded-full ${farbe.punkt}`}
      />
    );
  return null;
}

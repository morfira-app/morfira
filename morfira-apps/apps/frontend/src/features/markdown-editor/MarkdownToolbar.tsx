import { useState, type ComponentType, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Bold,
  Code,
  FileCode2,
  Italic,
  Keyboard,
  Link2,
  LinkIcon,
  List,
  ListOrdered,
  ListTodo,
  MessageSquareWarning,
  Minus,
  Quote,
  Redo2,
  Strikethrough,
  Table,
  Undo2,
} from 'lucide-react';

/** What a button of the bar triggers — the editor translates it into a formatting command. */
export type ToolbarCommand =
  | 'undo'
  | 'redo'
  | 'text'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'bold'
  | 'italic'
  | 'strike'
  | 'code'
  | 'bullet'
  | 'ordered'
  | 'task'
  | 'taskdone'
  | 'quote'
  | 'link'
  | 'extlink'
  | 'table'
  | 'codeblock'
  | 'callout'
  | 'rule'
  | 'date'
  | 'due';

export const HEADING_COMMANDS = ['text', 'h1', 'h2', 'h3', 'h4'] as const;

interface Button {
  command: ToolbarCommand;
  icon: ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
}

/** Groups with spacing between them: character · paragraph · insert. Heading and history come before them. */
const GROUPS: Button[][] = [
  [
    { command: 'bold', icon: Bold },
    { command: 'italic', icon: Italic },
    { command: 'strike', icon: Strikethrough },
    { command: 'code', icon: Code },
  ],
  [
    { command: 'bullet', icon: List },
    { command: 'ordered', icon: ListOrdered },
    { command: 'task', icon: ListTodo },
    { command: 'quote', icon: Quote },
  ],
  [
    { command: 'link', icon: Link2 },
    { command: 'extlink', icon: LinkIcon },
    { command: 'table', icon: Table },
    { command: 'codeblock', icon: FileCode2 },
    { command: 'callout', icon: MessageSquareWarning },
    { command: 'rule', icon: Minus },
  ],
];

/** Keyboard shortcuts of the overview: command → keys (`Mod` becomes Ctrl or ⌘). */
export const SHORTCUTS: readonly (readonly [ToolbarCommand | 'save' | 'slash' | 'find', string])[] =
  [
    ['bold', 'Mod+B'],
    ['italic', 'Mod+I'],
    ['strike', 'Mod+Shift+X'],
    ['extlink', 'Mod+K'],
    ['link', 'Mod+Shift+K'],
    ['h1', 'Mod+Alt+1'],
    ['h2', 'Mod+Alt+2'],
    ['h3', 'Mod+Alt+3'],
    ['text', 'Mod+Alt+0'],
    ['ordered', 'Mod+Shift+7'],
    ['bullet', 'Mod+Shift+8'],
    ['task', 'Mod+Shift+9'],
    ['taskdone', 'Mod+Enter'],
    ['slash', '/'],
    ['find', 'Mod+F'],
    ['save', 'Mod+S'],
    ['undo', 'Mod+Z'],
  ];

const istMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** `Mod+B` in the device's notation; the key names are supplied translated by the caller. */
export function shortcutText(
  keys: string,
  names: { ctrl: string; shift: string },
  mac = istMac()
): string {
  return keys
    .replace('Mod', mac ? '⌘' : names.ctrl)
    .replace('Shift', mac ? '⇧' : names.shift)
    .replace('Alt', mac ? '⌥' : 'Alt');
}

interface Props {
  onCommand: (c: ToolbarCommand) => void;
  /** Formats at the caret — their buttons appear pressed. */
  active?: ReadonlySet<string>;
  /** Further buttons of the caller on the right in the bar (attachment, AI help). */
  extras?: ReactNode;
}

/**
 * Formatting bar above the Markdown editor (Knowledge extension M12, extended with ADR 0520). It
 * writes the same characters one would otherwise type — whoever knows Markdown loses nothing,
 * whoever does not need not learn it. `onMouseDown` with `preventDefault`, so that the editor keeps
 * the selection on click. On narrow screens it is **one** swipeable row instead of three wrapped ones.
 */
export default function MarkdownToolbar({ onCommand, active, extras }: Props) {
  const { t } = useTranslation();
  const [kuerzel, setKuerzel] = useState(false);
  const tasten = { ctrl: t('markdownToolbar.key.ctrl'), shift: t('markdownToolbar.key.shift') };
  const ebene = HEADING_COMMANDS.find((h) => h !== 'text' && active?.has(h)) ?? 'text';
  const knopf = (aktiv: boolean) =>
    `shrink-0 rounded p-1 hover:bg-surface-muted hover:text-content ${
      aktiv ? 'bg-surface-muted text-content' : 'text-content-muted'
    }`;
  const gruppe = 'flex shrink-0 items-center gap-0.5 border-r border-edge pr-1';
  return (
    <div
      role="toolbar"
      aria-label={t('markdownToolbar.label')}
      className="relative flex flex-nowrap items-center gap-1 overflow-x-auto border-b border-edge bg-surface px-1 py-0.5 sm:flex-wrap sm:overflow-visible"
    >
      <div className={gruppe}>
        {(['undo', 'redo'] as const).map((command) => {
          const Icon = command === 'undo' ? Undo2 : Redo2;
          return (
            <button
              key={command}
              type="button"
              data-command={command}
              title={t(`markdownToolbar.${command}`)}
              aria-label={t(`markdownToolbar.${command}`)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onCommand(command)}
              className={knopf(false)}
            >
              <Icon className="h-4 w-4" aria-hidden />
            </button>
          );
        })}
      </div>
      <div className={gruppe}>
        <select
          value={ebene}
          data-command="heading"
          aria-label={t('markdownToolbar.heading')}
          title={t('markdownToolbar.heading')}
          onChange={(e) => onCommand(e.target.value as ToolbarCommand)}
          className="rounded border border-transparent bg-transparent py-0.5 pl-1 pr-5 text-xs text-content hover:border-edge"
        >
          {HEADING_COMMANDS.map((h) => (
            <option key={h} value={h}>
              {t(`markdownToolbar.${h}`)}
            </option>
          ))}
        </select>
      </div>
      {GROUPS.map((group, gi) => (
        <div key={gi} className={gruppe}>
          {group.map(({ command, icon: Icon }) => (
            <button
              key={command}
              type="button"
              data-command={command}
              aria-pressed={active?.has(command) ?? false}
              title={t(`markdownToolbar.${command}`)}
              aria-label={t(`markdownToolbar.${command}`)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onCommand(command)}
              className={knopf(active?.has(command) ?? false)}
            >
              <Icon className="h-4 w-4" aria-hidden />
            </button>
          ))}
        </div>
      ))}
      {extras && <div className="flex shrink-0 items-center gap-1">{extras}</div>}
      <button
        type="button"
        data-command="shortcuts"
        aria-expanded={kuerzel}
        title={t('markdownToolbar.shortcuts')}
        aria-label={t('markdownToolbar.shortcuts')}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setKuerzel((k) => !k)}
        className={`${knopf(kuerzel)} sm:ml-auto`}
      >
        <Keyboard className="h-4 w-4" aria-hidden />
      </button>
      {kuerzel && (
        <div
          role="dialog"
          aria-label={t('markdownToolbar.shortcuts')}
          data-testid="markdown-shortcuts"
          className="absolute right-1 top-full z-30 mt-1 max-h-80 w-72 overflow-y-auto rounded border border-edge bg-surface p-2 text-xs shadow-lg"
        >
          <p className="mb-1 text-content-muted">{t('markdownToolbar.slashHint')}</p>
          <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5">
            {SHORTCUTS.map(([command, keys]) => (
              <div key={command} className="contents">
                <dt className="text-content">{t(`markdownToolbar.short.${command}`)}</dt>
                <dd className="text-right font-mono text-content-muted">
                  {shortcutText(keys, tasten)}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
    </div>
  );
}

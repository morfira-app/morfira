import { Children, useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';

import {
  attachmentName,
  isAttachmentRef,
  isImageAttachment,
  parseEmbeds,
  renderEmbeds,
} from './attachment-embeds.js';
import { useAttachmentUrls } from './use-attachment-urls.js';

/** `[[Title]]` / `[[Title|Display]]` — in the editor the link, in the preview the display text. */
const WIKILINK = /\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/g;

/** Target of a link whose note does not (yet) exist — the preview shows it dashed. */
export const MISSING_LINK = '#wikilink-fehlt';

/**
 * Make wikilinks readable. Without ``resolve`` the preview shows the display text highlighted (the
 * element then does not know where a title leads). With ``resolve`` the link becomes a link: to the
 * address that the app names for the title, or — if the note does not exist — to ``MISSING_LINK``.
 * Before 2026-10 the preview deliberately had no navigation; the visual check showed that exactly this
 * was missing: you read “Geschaeftsidee” in bold and cannot get there.
 */
export function renderWikilinks(text: string, resolve?: (title: string) => string | null): string {
  return text.replace(WIKILINK, (_match, target: string, alias?: string) => {
    // `[[Title#Section]]` points to the note “Title” — before, the whole text including `#` was looked up as the
    // title, and every section link stood there as “does not exist yet” (M12).
    const hash = target.indexOf('#');
    const title = (hash === -1 ? target : target.slice(0, hash)).trim();
    const section =
      hash === -1
        ? ''
        : target
            .slice(hash + 1)
            .replace(/^\^/, '')
            .trim();
    const shown = section ? (title ? `${title} › ${section}` : section) : title;
    const label = (alias ?? shown).trim();
    if (!resolve) return `**${label}**`;
    const text = label.replace(/[[\]]/g, '');
    // `section=` carries the section; the editor jumps there (Knowledge expansion M2). A link into
    // the own note (`[[#Section]]`) sets only that — the other parameters stay (ADR 0132).
    const sectionQuery = section ? `section=${encodeURIComponent(section)}` : '';
    if (!title) return sectionQuery ? `[${text}](?${sectionQuery})` : `**${label}**`;
    const url = resolve(title);
    if (!url) return `[${text}](${MISSING_LINK})`;
    if (!sectionQuery) return `[${text}](${url})`;
    return `[${text}](${url}${url.includes('?') ? '&' : '?'}${sectionQuery})`;
  });
}

/**
 * Separate the YAML header of a note (`---` … `---`) from the text (pure).
 *
 * Markdown knows no front matter: the preview turned `status: offen` into a heading with a
 * line. The header is returned here as a list of properties — simply `key: value`,
 * lists stay as text; the real evaluation is done by Core.
 */
export function splitFrontmatter(text: string): {
  properties: Array<[string, string]>;
  body: string;
} {
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) return { properties: [], body: text };
  const properties: Array<[string, string]> = [];
  for (const line of (match[1] ?? '').split(/\r?\n/)) {
    const kv = /^([^:#\s][^:]*):\s*(.*)$/.exec(line);
    if (kv) properties.push([(kv[1] ?? '').trim(), (kv[2] ?? '').trim()]);
  }
  return { properties, body: text.slice(match[0].length) };
}

/** Comparison form of a heading: without margins, lowercase. */
function headingKey(text: string): string {
  return text.trim().toLowerCase();
}

/** The plain text of a React child — for headings that consist of text and emphasis. */
function textOf(children: ReactNode): string {
  return Children.toArray(children)
    .map((child) =>
      typeof child === 'string' || typeof child === 'number'
        ? String(child)
        : child && typeof child === 'object' && 'props' in child
          ? textOf((child.props as { children?: ReactNode }).children)
          : ''
    )
    .join('');
}

interface PreviewProps {
  text: string;
  /** Address for a link title; without it, links stay highlighted text. */
  resolveLink?: (title: string) => string | null;
  /** Opens an address within the app (navigation of the element). */
  onOpenLink?: (url: string) => void;
  /** For embedded attachments (`![[bild.png]]`) — without these three the embed stays text. */
  appId?: number;
  noteId?: string;
  attachmentConnector?: string;
  /** Heading the preview jumps to (`?section=`, Knowledge expansion M2). */
  section?: string;
  /** If the key changes (another note), it jumps again. */
  sectionKey?: string;
  /** Without a frame of its own and without a height of its own — embedded in another surface. */
  plain?: boolean;
}

/**
 * Live preview of the editor. Uses the same rendering chain as the
 * `markdown` element (react-markdown + GFM), extended by wikilink display and attachment embedding.
 */
export default function MarkdownPreview({
  text,
  resolveLink,
  onOpenLink,
  appId,
  noteId,
  attachmentConnector,
  section,
  sectionKey,
  plain = false,
}: PreviewProps) {
  const { t } = useTranslation();
  const boxRef = useRef<HTMLDivElement | null>(null);
  const jumped = useRef('');
  // The heading jumped to, briefly highlighted. As state, not on the DOM node: the
  // headings are created anew on every render (own components per call).
  const [mark, setMark] = useState<string | null>(null);
  useEffect(() => {
    const box = boxRef.current;
    if (!box || !section) return;
    const key = `${sectionKey ?? ''}|${section}`;
    if (jumped.current === key) return;
    const wanted = headingKey(section.split('›').pop() ?? '');
    const target = Array.from(box.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')).find(
      (h) => headingKey(h.textContent ?? '') === wanted
    );
    if (!target) return;
    jumped.current = key;
    // Only the box scrolls, not the page: it is as tall as the editor next to it.
    box.scrollTop = target.offsetTop - box.offsetTop;
    setMark(wanted);
    // With the text: if the note arrives only after the parameter, the jump happens on arrival.
  }, [section, sectionKey, text]);
  useEffect(() => {
    if (mark === null) return;
    const timer = setTimeout(() => setMark(null), 2000);
    return () => clearTimeout(timer);
  }, [mark]);
  const marked = (children: ReactNode) =>
    mark !== null && headingKey(textOf(children)) === mark ? { 'data-sprungziel': 'true' } : {};

  const { properties, body } = splitFrontmatter(text);
  const embeds = parseEmbeds(body);
  const attachmentUrls = useAttachmentUrls(appId ?? 0, noteId, attachmentConnector, embeds);
  return (
    <div
      ref={boxRef}
      className={`${
        plain ? '' : 'h-full overflow-auto rounded border border-gray-200 dark:border-gray-700 p-3'
      } text-sm text-gray-800 dark:text-gray-100 leading-relaxed [&_[data-sprungziel]]:bg-yellow-100 dark:[&_[data-sprungziel]]:bg-yellow-900/40`}
    >
      {properties.length > 0 && (
        <dl
          aria-label={t('noteEditor.properties')}
          className="mb-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 rounded bg-surface-muted px-3 py-2 text-xs"
        >
          {properties.map(([key, value]) => (
            <div key={key} className="contents">
              <dt className="text-content-muted">{key}</dt>
              <dd className="text-content break-words">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        // Let `attachment:` through: react-markdown's default discards every scheme except
        // http(s)/mailto & co. — the embed arrived without an address and stood there as a broken image
        // (found 2026-10-05, ADR 0226). Everything else still goes through the safe default.
        urlTransform={(url) => (isAttachmentRef(url) ? url : defaultUrlTransform(url))}
        components={{
          h1: ({ children }) => (
            <h1 className="text-2xl font-bold mt-4 mb-2 rounded" {...marked(children)}>
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="text-xl font-semibold mt-3 mb-1 rounded" {...marked(children)}>
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="text-lg font-semibold mt-2 mb-1 rounded" {...marked(children)}>
              {children}
            </h3>
          ),
          p: ({ children }) => <p className="mb-2">{children}</p>,
          ul: ({ children }) => <ul className="list-disc ml-5 mb-2 space-y-0.5">{children}</ul>,
          ol: ({ children }) => <ol className="list-decimal ml-5 mb-2 space-y-0.5">{children}</ol>,
          blockquote: ({ children }) => (
            <blockquote className="border-l-4 border-gray-200 dark:border-gray-700 pl-3 italic text-gray-600 dark:text-gray-300 my-2">
              {children}
            </blockquote>
          ),
          a: ({ href, children }) => {
            if (href === MISSING_LINK) {
              return (
                <span
                  title={t('noteEditor.missingLink')}
                  className="border-b border-dashed border-content-muted text-content-muted"
                >
                  {children}
                </span>
              );
            }
            // `#…` belongs to the app too: a link within the page would otherwise open a new window
            // to the same address, instead of asking the caller.
            const inApp = typeof href === 'string' && /^[?/#]/.test(href) && !href.startsWith('//');
            return (
              <a
                href={href}
                className="text-blue-600 dark:text-blue-400 hover:underline"
                {...(inApp && onOpenLink
                  ? {
                      onClick: (e: MouseEvent<HTMLAnchorElement>) => {
                        e.preventDefault();
                        onOpenLink(href);
                      },
                    }
                  : { target: '_blank', rel: 'noopener noreferrer' })}
              >
                {children}
              </a>
            );
          },
          code: ({ children }) => (
            <code className="bg-gray-100 dark:bg-gray-700 rounded px-1 py-0.5 font-mono text-xs">
              {children}
            </code>
          ),
          img: ({ src, alt }) => {
            if (!isAttachmentRef(typeof src === 'string' ? src : undefined)) {
              return (
                <img
                  src={typeof src === 'string' ? src : ''}
                  alt={alt ?? ''}
                  className="max-w-full rounded"
                />
              );
            }
            const name = attachmentName(String(src));
            const resolved = attachmentUrls[name];
            // Not yet loaded or not resolvable: show the file name instead of a broken
            // image — a visible gap is more honest than a shattered symbol.
            if (!resolved) {
              return <span className="text-xs text-gray-500 dark:text-gray-400">📎 {name}</span>;
            }
            // A PDF or a text file is not an image: as a link that opens it.
            if (!isImageAttachment(name)) {
              return (
                <a
                  href={resolved}
                  target="_blank"
                  rel="noopener noreferrer"
                  download={name}
                  className="text-blue-600 dark:text-blue-400 hover:underline"
                >
                  📎 {name}
                </a>
              );
            }
            return <img src={resolved} alt={alt || name} className="max-w-full rounded my-2" />;
          },
        }}
      >
        {renderWikilinks(renderEmbeds(body), resolveLink)}
      </ReactMarkdown>
    </div>
  );
}

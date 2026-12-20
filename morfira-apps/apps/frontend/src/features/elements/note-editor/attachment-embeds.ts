/**
 * Embedded attachments in a note: `![[bild.png]]`.
 *
 * Two pure functions, so that detection can be checked without a network and without a component — and so that
 * the distinction from the link `[[titel]]` stands in exactly one place: the exclamation mark turns
 * a link into an embed. Without this distinction every embed would additionally be rendered as a
 * link and the file name would stand bold in the text.
 */

/** `![[datei.png]]` — embed. Deliberately without an alias part: a file name is the address. */
const EMBED = /!\[\[([^\]|]+)\]\]/g;

/** The scheme under which an embed travels in the Markdown chain until it is resolved. */
export const ATTACHMENT_SCHEME = 'attachment:';

/** The file names of all embeds, without duplicates and in order of appearance. */
export function parseEmbeds(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  for (const match of (text || '').matchAll(EMBED)) {
    const name = (match[1] ?? '').trim();
    if (name && !seen.has(name)) {
      seen.add(name);
      found.push(name);
    }
  }
  return found;
}

/**
 * Rewrite embeds into ordinary Markdown images — with `attachment:` as the address.
 *
 * The actual address is only inserted by the component, because it is a short-lived object URL.
 * Here only the form that the Markdown chain understands is produced.
 */
export function renderEmbeds(text: string): string {
  return (text || '').replace(
    EMBED,
    // Encoded: a space in the file name (“Angebot Schmidt.pdf”) would otherwise end the
    // Markdown address, and the embed would become text (ADR 0226).
    (_match, name: string) =>
      `![${name.trim()}](${ATTACHMENT_SCHEME}${encodeURIComponent(name.trim())})`
  );
}

/** Whether an image address is an embed that has not yet been resolved. */
export function isAttachmentRef(src: string | undefined): boolean {
  return typeof src === 'string' && src.startsWith(ATTACHMENT_SCHEME);
}

/** The file name from an `attachment:` address. */
export function attachmentName(src: string): string {
  const raw = src.slice(ATTACHMENT_SCHEME.length);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw; // not a validly encoded name — leave it as it came
  }
}

/** Whether an attachment can be shown as an image (by extension) — otherwise it becomes a link. */
export function isImageAttachment(name: string): boolean {
  return /\.(png|jpe?g|gif|webp|svg)$/i.test(name);
}

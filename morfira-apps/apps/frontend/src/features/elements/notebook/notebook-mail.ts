/**
 * Mails in the notebook (ADR 0525) — pure: what a mail is, the element recognizes by extension and type.
 * What is in the file is checked only by Core (it rejects an `.eml` without a mail header).
 */

const MAIL_TYPEN = new Set(['message/rfc822', 'application/vnd.ms-outlook']);

/** Is the file a mail? Thunderbird delivers `.eml` with `message/rfc822`, Outlook `.msg`. */
export function isMailFile(file: { name: string; type: string }): boolean {
  return /\.(eml|msg)$/i.test(file.name) || MAIL_TYPEN.has(file.type.toLowerCase());
}

/** The links to filed mails, as they land in the text at the caret (E6). */
export function mailLinks(titles: readonly string[]): string {
  return titles.map((t) => `[[${t}]]`).join(' ');
}

/**
 * Put text on the clipboard — also **without** a secure context.
 *
 * `navigator.clipboard` exists only under HTTPS or on `localhost`. For an on-prem product
 * that runs on the internal network via an IP, this is the normal case — there every copy button was
 * ineffective: two call sites threw (swallowed by a `try/catch`, so without any
 * feedback), two silently ran into nothing thanks to `?.`. The user pressed a button, and nothing
 * happened.
 *
 * Hence two stages: the standard path where it exists — otherwise the old `execCommand('copy')` via
 * a short-lived text field. It is deprecated, but present in all browsers and **not**
 * tied to a secure context; as long as there is no other way, it is the difference
 * between “works” and “does not work”.
 *
 * Returns **whether** it worked: the caller must be able to show the failure instead of
 * claiming success.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  // 1. Standard path (HTTPS/localhost). Throws on missing permission — then stage 2.
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // On to the fallback: a denied permission is no reason to give up.
    }
  }

  if (typeof document === 'undefined') return false;

  // 2. Fallback: selection in a hidden text field + execCommand.
  const area = document.createElement('textarea');
  area.value = text;
  // Outside the viewport instead of `display:none` — a field that is not rendered cannot be
  // selected, and without a selection `execCommand` copies nothing.
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.top = '-1000px';
  area.style.opacity = '0';
  document.body.appendChild(area);

  const previous = document.activeElement as HTMLElement | null;
  try {
    area.select();
    area.setSelectionRange(0, text.length);
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
    // Return focus, otherwise keyboard operation loses its place.
    previous?.focus?.();
  }
}

/**
 * Put formatted text on the clipboard — for pasting into mail and word processors.
 *
 * Two stages like `copyToClipboard`: `ClipboardItem` with HTML **and** plain text where the browser
 * allows it (secure context), otherwise the selection of a short-lived, already sanitized element with
 * `execCommand('copy')`. The caller passes **sanitized** HTML; nothing is checked here anymore.
 * Returns whether it worked.
 */
export async function copyRichText(html: string, plain: string): Promise<boolean> {
  if (
    typeof navigator !== 'undefined' &&
    typeof ClipboardItem !== 'undefined' &&
    navigator.clipboard?.write
  ) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([plain], { type: 'text/plain' }),
        }),
      ]);
      return true;
    } catch {
      // Denied or unsupported — the fallback path below knows none of these limits.
    }
  }
  if (typeof document === 'undefined') return false;
  const box = document.createElement('div');
  box.contentEditable = 'true';
  box.style.position = 'fixed';
  box.style.top = '-10000px';
  box.style.opacity = '0';
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  box.append(...Array.from(parsed.body.childNodes).map((n) => document.importNode(n, true)));
  document.body.appendChild(box);
  const previous = document.activeElement as HTMLElement | null;
  try {
    const range = document.createRange();
    range.selectNodeContents(box);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
    const ok = document.execCommand('copy');
    sel?.removeAllRanges();
    return ok;
  } catch {
    return false;
  } finally {
    box.remove();
    previous?.focus?.();
  }
}

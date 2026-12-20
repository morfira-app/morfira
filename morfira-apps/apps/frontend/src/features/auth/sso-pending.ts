/**
 * Protection against login CSRF via the token in the URL fragment (ADR 0171).
 *
 * The OIDC callback hands over the internal JWT as `/login#token=…`. The sign-in page used to accept every
 * token that arrived this way — even one that a stranger had put into a link. Whoever opened it
 * then worked unnoticed in the stranger's account, and what they entered landed there.
 *
 * Without any change to the protocol this can be bound in the browser: Whoever begins the SSO sign-in **here**
 * leaves a marker in the tab's `sessionStorage`; the way back from the identity provider
 * lands in the same tab and finds it. A foreign link finds none — only this application itself can
 * write to `sessionStorage`. The marker is valid as long as the server's transaction cookie
 * (ten minutes) and only once.
 */
const SSO_PENDING_KEY = 'morfira-sso-pending';
const SSO_PENDING_MAX_AGE_MS = 10 * 60 * 1000;

/** Call before jumping to the identity provider. */
export function markSsoPending(nowMs: number = Date.now()): void {
  try {
    sessionStorage.setItem(SSO_PENDING_KEY, String(nowMs));
  } catch {
    // without sessionStorage the returning token is rejected — better to sign in once more than to risk it
  }
}

/** Has this tab begun an SSO sign-in that is still valid? Consumes the marker. */
export function consumeSsoPending(nowMs: number = Date.now()): boolean {
  try {
    const raw = sessionStorage.getItem(SSO_PENDING_KEY);
    sessionStorage.removeItem(SSO_PENDING_KEY);
    if (!raw) return false;
    const started = Number(raw);
    return Number.isFinite(started) && nowMs - started >= 0 && nowMs - started <= SSO_PENDING_MAX_AGE_MS;
  } catch {
    return false;
  }
}

import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface AuthUser {
  userId: number;
  username: string;
  displayName: string;
  domain: string;
  roles: string[];
  isAdmin: boolean;
  isSuperAdmin: boolean;
  /** A PIN session on a shared device (ADR 0328) — the person, logged in via the device. */
  dev?: { id: number; login: string };
}

/** The logged-in shared device (ADR 0328): it stays while people come and go. */
export interface DeviceSession {
  token: string;
  login: string;
  displayName: string;
}

export interface LogoutOptions {
  /**
   * Revoke the token on the server (default). `false` if the server has already rejected it
   * (401) — a revoke call with a dead token would only be another 401.
   */
  revoke?: boolean;
  /**
   * Why the session ends, if not by the person's own click — the login page says it (ADR 0616).
   * `leerlauf` = signed out after silence.
   */
  grund?: 'leerlauf';
}

/**
 * A failed call to the login endpoints — with the server's `code`, so that the
 * login page can distinguish “locked” from “wrong password” without scanning English texts.
 * A class of its own instead of `ApiClientError`: `api-client.ts` imports this store, an
 * import in the opposite direction would be a cycle.
 */
export class AuthRequestError extends Error {
  readonly code: string;
  readonly status: number;
  /** What the server says about it — e.g. the remaining PIN attempts (`{ remaining }`). */
  readonly details: unknown;

  constructor(code: string, message: string, status: number, details?: unknown) {
    super(message);
    this.name = 'AuthRequestError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

/**
 * Result of the login. If the initial password still has to be changed (local accounts, ADR 0280),
 * the token does **not** end up in the store: the server allows only the password change and
 * logout with it — stored as a session, the shell would load and run into nothing but 403s. The login page
 * holds it instead until the change is done.
 */
export type LoginResult =
  | { mustChangePassword: false; device?: true; totpRequired?: false }
  | { mustChangePassword: true; provisionalToken: string; totpRequired?: false }
  /**
   * The password was right, the second factor is still missing (ADR 0616). Like the pending password
   * change, the token for the step stays out of the store: the server lets it do only that step.
   */
  | { totpRequired: true; provisionalToken: string; mustChangePassword: false };

async function readAuthError(response: Response, fallback: string): Promise<AuthRequestError> {
  const err = (await response.json().catch(() => ({}))) as {
    code?: string;
    message?: string;
    details?: unknown;
  };
  return new AuthRequestError(
    err.code ?? 'HTTP_ERROR',
    err.message ?? fallback,
    response.status,
    err.details
  );
}

interface AuthState {
  token: string | null;
  user: AuthUser | null;
  /**
   * The shared device, if this browser is one (ADR 0328). `token`/`user` are then the
   * person currently working on it — or empty while the person selection is open.
   */
  device: DeviceSession | null;
  /** On the device: person + PIN → PIN session (or with password if the PIN is locked). */
  selectPerson: (personId: number, secret: { pin: string } | { password: string }) => Promise<void>;
  /** Log out the device itself — afterwards it needs its password again. */
  logoutDevice: () => Promise<void>;
  login: (username: string, password: string, provider?: string) => Promise<LoginResult>;
  /**
   * Change one's own password (local accounts only, ADR 0280) and take over the new token — the
   * server ends all sessions of the account in the process. `token` is the provisional token from the
   * login if no session is in the store yet; otherwise the running one applies.
   *
   * Deliberately bypassing the `api` client: a wrong current password is answered by the server with
   * 401, and the client would then log the whole user out.
   */
  changePassword: (currentPassword: string, newPassword: string, token?: string) => Promise<void>;
  /**
   * The second step of the sign-in (ADR 0616): the code from the authenticator app, with the token
   * the login handed out for it. Ends like a login — in a session, or in the forced password change.
   */
  completeTotp: (provisionalToken: string, code: string) => Promise<LoginResult>;
  /** Revoke a provisional token (change pending) on the server — for whoever cancels the change. */
  discardProvisionalToken: (token: string) => Promise<void>;
  /** Take over a session from a finished internal JWT (redirect login, e.g. OIDC, G3). */
  loginWithToken: (token: string) => void;
  /**
   * Ends the session **completely** (ADR 0171): revokes the token on the server, empties the local
   * session, everything that hung on it (query cache, notification stream — via
   * `onSessionEnd`), the `sessionStorage` and reloads the login page.
   *
   * On a shared device (ADR 0328) only the **person** ends: the same cleanup happens, but
   * the page reloads the person selection, and the device stays logged in. Reloading is
   * deliberate — a switch without reloading would have to know every storage in the browser in which the
   * previous person left data (spike V5).
   */
  logout: (options?: LogoutOptions) => Promise<void>;
}

function decodePayload(token: string): Record<string, unknown> | null {
  try {
    const payload = token.split('.')[1];
    if (!payload) return null;
    return JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/'))) as Record<
      string,
      unknown
    >;
  } catch {
    return null;
  }
}

function decodeJwt(token: string): AuthUser | null {
  return decodePayload(token) as AuthUser | null;
}

/**
 * Has the token expired according to its own claim? Only a pre-check for the UI —
 * the server decides. It prevents a token lying in `localStorage` for days from
 * first showing a logged-in UI on opening and then crashing on the first request.
 */
export function isTokenExpired(token: string, nowMs: number = Date.now()): boolean {
  const exp = decodePayload(token)?.['exp'];
  return typeof exp === 'number' && exp * 1000 <= nowMs;
}

// ── Cleanup on session end (ADR 0171) ────────────────────────────────────────────────────────
// Whatever hangs on the session registers itself here instead of the store knowing it: the query cache
// lives in `main.tsx`, the notification stream in its own store — both import
// this store, an import in the opposite direction would be a cycle.
const sessionEndListeners = new Set<() => void>();

/** Clean up on every session end (logout or token rejected by the server). */
export function onSessionEnd(listener: () => void): () => void {
  sessionEndListeners.add(listener);
  return () => {
    sessionEndListeners.delete(listener);
  };
}

/** Is a logout running right now? Parallel 401s would otherwise each trigger one on their own. */
let ending = false;

function runSessionEndCleanup(): void {
  for (const listener of sessionEndListeners) {
    // A faulty cleaner must not hold up the others — nor the logout.
    try {
      listener();
    } catch (err) {
      console.error('Session cleanup failed:', err);
    }
  }
  // Cross-page state (flow store) lay here for the next user on the same device.
  try {
    sessionStorage.clear();
  } catch {
    // without sessionStorage (blocked) there is also nothing to empty
  }
}

/** Revoke a token on the server — best effort: the logout happens locally anyway. */
async function widerrufe(token: string): Promise<void> {
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    // Best-effort: clear the local session even if the revoke call fails.
  }
}

/** Where to go after a session ends — without a reload loop on the target page itself. */
function gehe(pfad: '/login' | '/geraet', grund?: LogoutOptions['grund']): void {
  if (window.location.pathname === pfad) return;
  // Only the login page explains itself; the person picker of a shared device needs no reason.
  window.location.replace(grund && pfad === '/login' ? `${pfad}?grund=${grund}` : pfad);
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      token: null,
      user: null,
      device: null,

      login: async (username: string, password: string, provider?: string) => {
        const response = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // `provider` only matters when several credential providers are active (G3 multi-provider).
          body: JSON.stringify(
            provider ? { username, password, provider } : { username, password }
          ),
        });

        if (!response.ok) throw await readAuthError(response, 'Login failed');

        const { token, mustChangePassword, device, totpRequired } = (await response.json()) as {
          token: string;
          mustChangePassword?: boolean;
          device?: boolean;
          totpRequired?: boolean;
        };
        if (totpRequired) {
          return { totpRequired: true, provisionalToken: token, mustChangePassword: false };
        }
        if (mustChangePassword) return { mustChangePassword: true, provisionalToken: token };
        if (device) {
          // A device is no session for the UI: it shows only the person selection.
          const g = decodeJwt(token);
          set({
            device: {
              token,
              login: g?.username ?? username,
              displayName: g?.displayName ?? username,
            },
            token: null,
            user: null,
          });
          return { mustChangePassword: false, device: true };
        }
        set({ token, user: decodeJwt(token) });
        return { mustChangePassword: false };
      },

      selectPerson: async (personId, secret) => {
        const device = get().device;
        if (!device) throw new AuthRequestError('UNAUTHORIZED', 'No device session', 401);
        const pfad = 'pin' in secret ? '/api/auth/geraet/person' : '/api/auth/geraet/entsperren';
        const response = await fetch(pfad, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${device.token}` },
          body: JSON.stringify({ personId, ...secret }),
        });
        if (response.status === 401) {
          const err = await readAuthError(response, 'Device session ended');
          // Wrong PIN/wrong password are not the end of the device — everything else is.
          if (err.code !== 'INVALID_PIN' && err.code !== 'INVALID_CREDENTIALS') {
            await get().logoutDevice();
          }
          throw err;
        }
        if (!response.ok) throw await readAuthError(response, 'Login failed');
        const { token } = (await response.json()) as { token: string };
        set({ token, user: decodeJwt(token) });
      },

      logoutDevice: async () => {
        const { device, token } = get();
        if (token) await widerrufe(token);
        if (device) await widerrufe(device.token);
        set({ token: null, user: null, device: null });
        runSessionEndCleanup();
        gehe('/login');
      },

      changePassword: async (currentPassword: string, newPassword: string, token?: string) => {
        const bearer = token ?? get().token;
        if (!bearer) throw new AuthRequestError('UNAUTHORIZED', 'Not signed in', 401);
        const response = await fetch('/api/auth/password', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${bearer}` },
          body: JSON.stringify({ currentPassword, newPassword }),
        });
        if (!response.ok) throw await readAuthError(response, 'Password change failed');
        const { token: fresh } = (await response.json()) as { token: string };
        set({ token: fresh, user: decodeJwt(fresh) });
      },

      completeTotp: async (provisionalToken: string, code: string) => {
        // Bypassing the `api` client like the password change: a wrong code is a 401, and the
        // client would answer that by ending a session that does not exist yet.
        const response = await fetch('/api/auth/totp', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${provisionalToken}`,
          },
          body: JSON.stringify({ code }),
        });
        if (!response.ok) throw await readAuthError(response, 'Second factor failed');
        const { token, mustChangePassword } = (await response.json()) as {
          token: string;
          mustChangePassword?: boolean;
        };
        if (mustChangePassword) return { mustChangePassword: true, provisionalToken: token };
        set({ token, user: decodeJwt(token) });
        return { mustChangePassword: false };
      },

      discardProvisionalToken: async (token: string) => {
        try {
          await fetch('/api/auth/logout', {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
          });
        } catch {
          // Best-effort: the provisional token can only do the change and the logout anyway.
        }
      },

      loginWithToken: (token: string) => set({ token, user: decodeJwt(token) }),

      logout: async (options?: LogoutOptions) => {
        if (ending) return;
        ending = true;
        const amGeraet = get().device !== null;
        try {
          const token = get().token;
          if (token && options?.revoke !== false) await widerrufe(token);
          set({ token: null, user: null });
          runSessionEndCleanup();
        } finally {
          ending = false;
        }
        // A real page change instead of a router navigation: it discards every state in
        // memory that nobody deregistered, and `replace` does not leave the logged-out page in the
        // history. Not on the target page itself — there it would only be a reload loop.
        gehe(amGeraet ? '/geraet' : '/login', options?.grund);
      },
    }),
    {
      name: 'morfira-auth',
      partialize: (state) => ({ token: state.token, user: state.user, device: state.device }),
      // Do not take over an expired token in the first place (finding from ADR 0171): otherwise the
      // UI would show, after days, a logged-in session that collapses on the first request.
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<Pick<AuthState, 'token' | 'user' | 'device'>>;
        const device = p.device && !isTokenExpired(p.device.token) ? p.device : null;
        if (!p.token || isTokenExpired(p.token))
          return { ...current, token: null, user: null, device };
        return { ...current, token: p.token, user: p.user ?? decodeJwt(p.token), device };
      },
    }
  )
);

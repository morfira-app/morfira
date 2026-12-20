import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Local accounts (ADR 0280) — the service against an in-memory table, with **real** Argon2id.
 * The stand-in knows exactly the statements from `konten.ts`; a new statement there that it does
 * not know makes the test fail loudly instead of passing silently.
 */

interface Zeile {
  id: number;
  login: string;
  display_name: string | null;
  password_hash: string;
  is_admin: boolean;
  is_super_admin: boolean;
  locked: boolean;
  must_change_password: boolean;
  failed_logins: number;
  last_failed_at: Date | null;
  last_login_at: Date | null;
  password_changed_at: Date | null;
  created_by: string | null;
  created_at: Date;
}
const tabelle: Zeile[] = [];
const widerrufe: string[] = [];

function finde(login: unknown): Zeile | undefined {
  return tabelle.find((z) => z.login.toLowerCase() === String(login).toLowerCase());
}

const query = vi.fn(async (sql: string, p: unknown[] = []) => {
  const s = sql.replace(/\s+/g, ' ');
  if (s.includes('INSERT INTO app.revoked_user_session')) {
    widerrufe.push(String(p[0]));
    return { rows: [] };
  }
  if (s.startsWith('SELECT 1 FROM app.user_account WHERE lower(login)')) {
    return { rows: finde(p[0]) ? [{ '?column?': 1 }] : [] };
  }
  if (s.includes('FROM app.user_account WHERE lower(login) = lower($1)')) {
    const z = finde(p[0]);
    return { rows: z ? [{ ...z }] : [] };
  }
  if (s.includes('FROM app.user_account WHERE id = $1')) {
    const z = tabelle.find((t) => t.id === p[0]);
    return { rows: z ? [{ ...z }] : [] };
  }
  if (s.includes('FROM app.user_account ORDER BY')) return { rows: tabelle.map((z) => ({ ...z })) };
  if (s.startsWith('INSERT INTO app.user_account')) {
    const z: Zeile = {
      id: tabelle.length + 1,
      login: String(p[0]),
      display_name: (p[1] as string | null) ?? null,
      password_hash: String(p[2]),
      is_admin: Boolean(p[3]),
      is_super_admin: Boolean(p[4]),
      locked: false,
      must_change_password: true,
      failed_logins: 0,
      last_failed_at: null,
      last_login_at: null,
      password_changed_at: null,
      created_by: String(p[5]),
      created_at: new Date(),
    };
    tabelle.push(z);
    return { rows: [{ ...z }] };
  }
  const z = tabelle.find((t) => t.id === p[0]);
  if (s.includes('SET failed_logins = CASE WHEN last_failed_at')) {
    const grenze = p[1] as Date;
    z!.failed_logins = z!.last_failed_at && z!.last_failed_at < grenze ? 1 : z!.failed_logins + 1;
    z!.last_failed_at = p[2] as Date;
    return { rows: [] };
  }
  if (s.includes('SET failed_logins = 0, last_failed_at = NULL, last_login_at')) {
    z!.failed_logins = 0;
    z!.last_failed_at = null;
    z!.last_login_at = p[1] as Date;
    if (p[2]) z!.password_hash = String(p[2]);
    return { rows: [] };
  }
  if (s.includes('SET display_name = $2, is_admin = $3')) {
    Object.assign(z!, {
      display_name: p[1],
      is_admin: p[2],
      is_super_admin: p[3],
      locked: p[4],
      failed_logins: p[4] === false ? 0 : z!.failed_logins,
    });
    return { rows: [{ ...z! }] };
  }
  if (s.includes('SET password_hash = $2, must_change_password = true')) {
    Object.assign(z!, { password_hash: p[1], must_change_password: true, failed_logins: 0 });
    return { rows: [{ ...z! }] };
  }
  if (s.includes('SET password_hash = $2, must_change_password = false')) {
    Object.assign(z!, { password_hash: p[1], must_change_password: false, failed_logins: 0 });
    return { rows: [] };
  }
  if (s.startsWith('DELETE FROM app.user_account')) {
    tabelle.splice(tabelle.indexOf(z!), 1);
    return { rows: [] };
  }
  throw new Error(`Attrappe kennt die Anweisung nicht: ${s.slice(0, 80)}`);
});

vi.mock('../db/pool.js', () => ({
  pool: { query: (sql: string, p?: unknown[]) => query(sql, p), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const konten = await import('../services/auth/konten.js');
const { hashPasswort, pruefePasswort, brauchtNeuenHash, kontoAnmelden, legeKontoAn } = konten;

const SUPER = { username: 'chefin', isSuperAdmin: true };
const ADMIN = { username: 'buero', isSuperAdmin: false };

beforeEach(() => {
  tabelle.length = 0;
  widerrufe.length = 0;
  query.mockClear();
});

async function konto(login: string, extra: Partial<Zeile> = {}): Promise<Zeile> {
  await legeKontoAn(
    { login, password: 'richtig-und-lang', isAdmin: false, isSuperAdmin: false },
    SUPER
  );
  const z = finde(login)!;
  Object.assign(z, extra);
  return z;
}

describe('Hash: Argon2id mit den Werten aus Spike V4', () => {
  it('erzeugt einen Argon2id-PHC-String mit m=46 MiB, t=1, p=1', async () => {
    const h = await hashPasswort('ein-gutes-passwort');
    expect(h.startsWith('$argon2id$v=19$m=47104,t=1,p=1$')).toBe(true);
    expect(brauchtNeuenHash(h)).toBe(false);
  });

  it('prüft richtig und falsch, und ein kaputter Hash ist kein Zugang', async () => {
    const h = await hashPasswort('ein-gutes-passwort');
    expect(await pruefePasswort(h, 'ein-gutes-passwort')).toBe(true);
    expect(await pruefePasswort(h, 'ein-anderes-passwort')).toBe(false);
    expect(await pruefePasswort('kein-hash', 'egal')).toBe(false);
  });

  it('erkennt alte Parameter als neu zu hashen', () => {
    expect(brauchtNeuenHash('$argon2id$v=19$m=19456,t=2,p=1$abc$def')).toBe(true);
  });
});

describe('Anmelden', () => {
  it('liefert Name, Kennung, Gruppen und die Wechsel-Pflicht', async () => {
    await legeKontoAn(
      { login: 'Meister', password: 'richtig-und-lang', isAdmin: true, isSuperAdmin: false },
      SUPER
    );
    const id = await kontoAnmelden('meister', 'richtig-und-lang');
    expect(id).toMatchObject({
      userId: 1,
      username: 'Meister',
      isAdmin: true,
      isSuperAdmin: false,
      groups: ['user', 'admin'],
      mustChangePassword: true,
    });
  });

  it('antwortet auf unbekannten Namen und falsches Passwort gleich', async () => {
    await konto('geselle');
    const a = await kontoAnmelden('niemand', 'x').catch((e: { code: string }) => e.code);
    const b = await kontoAnmelden('geselle', 'falsch').catch((e: { code: string }) => e.code);
    expect(a).toBe('INVALID_CREDENTIALS');
    expect(b).toBe('INVALID_CREDENTIALS');
    expect(finde('geselle')!.failed_logins).toBe(1);
  });

  it('nennt die Sperre nur dem, der das richtige Passwort kennt', async () => {
    await konto('geselle', { locked: true });
    await expect(kontoAnmelden('geselle', 'falsch')).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    await expect(kontoAnmelden('geselle', 'richtig-und-lang')).rejects.toMatchObject({
      code: 'ACCOUNT_LOCKED',
    });
  });

  it('bremst nach zehn Fehlversuchen eine Viertelstunde — auch das richtige Passwort', async () => {
    const jetzt = new Date('2026-10-15T10:00:00Z');
    await konto('geselle', {
      failed_logins: 10,
      last_failed_at: new Date(jetzt.getTime() - 60_000),
    });
    await expect(kontoAnmelden('geselle', 'richtig-und-lang', jetzt)).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    const spaeter = new Date(jetzt.getTime() + 15 * 60_000);
    await expect(kontoAnmelden('geselle', 'richtig-und-lang', spaeter)).resolves.toMatchObject({
      username: 'geselle',
    });
    expect(finde('geselle')!.failed_logins).toBe(0);
  });

  it('hasht still neu, wenn der gespeicherte Hash alte Parameter trägt', async () => {
    const { hash } = await import('@node-rs/argon2');
    const alt = await hash('richtig-und-lang', { memoryCost: 19_456, timeCost: 2, parallelism: 1 });
    await konto('geselle', { password_hash: alt });
    await kontoAnmelden('geselle', 'richtig-und-lang');
    expect(brauchtNeuenHash(finde('geselle')!.password_hash)).toBe(false);
  });
});

describe('Anlegen und Verwalten', () => {
  it('weist einen vergebenen Namen ab — ohne Rücksicht auf Groß/Klein', async () => {
    await konto('Geselle');
    await expect(
      legeKontoAn(
        { login: 'geselle', password: 'richtig-und-lang', isAdmin: false, isSuperAdmin: false },
        SUPER
      )
    ).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('lässt den Namen nicht als Passwort zu', async () => {
    await expect(
      legeKontoAn(
        { login: 'geselle123', password: 'GESELLE123', isAdmin: false, isSuperAdmin: false },
        SUPER
      )
    ).rejects.toMatchObject({ code: 'PASSWORD_POLICY' });
  });

  it('vergibt die Superadmin-Stufe nur durch einen Superadmin', async () => {
    await expect(
      legeKontoAn(
        { login: 'neu', password: 'richtig-und-lang', isAdmin: true, isSuperAdmin: true },
        ADMIN
      )
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('beendet die Sitzungen, wenn Stufe oder Sperre sich ändern — nicht beim Anzeigenamen', async () => {
    const z = await konto('geselle');
    await konten.aendereKonto(z.id, { displayName: 'Jan' }, ADMIN);
    expect(widerrufe).toEqual([]);
    await konten.aendereKonto(z.id, { locked: true }, ADMIN);
    expect(widerrufe).toEqual(['geselle']);
    await konten.aendereKonto(z.id, { isAdmin: true }, ADMIN);
    expect(widerrufe).toEqual(['geselle', 'geselle']);
  });

  it('lässt das eigene Konto nicht sperren, herabstufen oder löschen', async () => {
    const z = await konto('buero', { is_admin: true });
    await expect(konten.aendereKonto(z.id, { locked: true }, ADMIN)).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    await expect(konten.aendereKonto(z.id, { isAdmin: false }, ADMIN)).rejects.toMatchObject({
      code: 'BAD_REQUEST',
    });
    await expect(konten.loescheKonto(z.id, ADMIN)).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('lässt einen Admin kein Superadmin-Konto sperren', async () => {
    const z = await konto('chefin', { is_admin: true, is_super_admin: true });
    await expect(konten.aendereKonto(z.id, { locked: true }, ADMIN)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  it('nimmt mit dem Admin-Recht auch die Superadmin-Stufe', async () => {
    const z = await konto('vize', { is_admin: true, is_super_admin: true });
    const { nachher } = await konten.aendereKonto(z.id, { isAdmin: false }, SUPER);
    expect(nachher).toMatchObject({ isAdmin: false, isSuperAdmin: false });
  });

  it('setzt das Passwort zurück, erzwingt den Wechsel und beendet die Sitzungen', async () => {
    const z = await konto('geselle', { must_change_password: false, failed_logins: 4 });
    const k = await konten.setzePasswortZurueck(z.id, 'ganz-neues-passwort', ADMIN);
    expect(k.mustChangePassword).toBe(true);
    expect(finde('geselle')!.failed_logins).toBe(0);
    expect(widerrufe).toEqual(['geselle']);
    await expect(kontoAnmelden('geselle', 'ganz-neues-passwort')).resolves.toBeDefined();
  });

  it('gibt nie den Passwort-Hash heraus', async () => {
    await konto('geselle');
    const liste = await konten.listeKonten();
    expect(JSON.stringify(liste)).not.toContain('argon2');
  });
});

describe('Das eigene Passwort ändern', () => {
  it('verlangt das bisherige Passwort', async () => {
    await konto('geselle');
    await expect(
      konten.aendereEigenesPasswort('geselle', 'falsch', 'ein-neues-passwort')
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });

  it('verlangt ein anderes als das bisherige', async () => {
    await konto('geselle');
    await expect(
      konten.aendereEigenesPasswort('geselle', 'richtig-und-lang', 'richtig-und-lang')
    ).rejects.toMatchObject({ code: 'PASSWORD_POLICY' });
  });

  it('hebt die Wechsel-Pflicht auf und beendet alle Sitzungen', async () => {
    await konto('geselle');
    const { identitaet, revokedBeforeMs } = await konten.aendereEigenesPasswort(
      'geselle',
      'richtig-und-lang',
      'ein-neues-passwort'
    );
    expect(finde('geselle')!.must_change_password).toBe(false);
    expect(widerrufe).toEqual(['geselle']);
    expect(identitaet.username).toBe('geselle');
    expect(revokedBeforeMs).toBeGreaterThan(0);
    await expect(kontoAnmelden('geselle', 'ein-neues-passwort')).resolves.toMatchObject({
      mustChangePassword: false,
    });
  });
});

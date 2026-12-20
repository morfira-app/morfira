import { createKontoSchema } from '@morfira/zod-schemas';

import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';
import { audit } from '../services/audit-service.js';
import { legeKontoAn } from '../services/auth/konten.js';
import { betriebsSprache, text } from '../services/texte/index.js';

/**
 * Create the first account of an instance (ADR 0280) — without a UI, because without an account
 * nobody gets in in production (the dev login is blocked there). Runs in the backend container:
 *
 *   echo 'erstes-passwort' | docker compose exec -T apps-backend \
 *     node dist/cli/konto-anlegen.js meister --admin --name "Meister Lindner"
 *
 * The password comes via standard input, never as an argument or environment variable — otherwise
 * it would be in the process list and in the shell history. The owner must change it on first
 * login. Suite wrapper: `scripts/konto-anlegen.sh`.
 */

// Output for the human at the terminal, not a log — hence `write` instead of logger/`console`.
const sage = (text: string) => process.stdout.write(`${text}\n`);
const klage = (text: string) => process.stderr.write(`${text}\n`);

function argument(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

async function passwortLesen(): Promise<string> {
  const teile: Buffer[] = [];
  for await (const teil of process.stdin) teile.push(teil as Buffer);
  return Buffer.concat(teile).toString('utf8').split('\n')[0]?.trimEnd() ?? '';
}

async function main(): Promise<number> {
  const login = process.argv[2];
  if (!login || login.startsWith('--')) {
    klage(text(betriebsSprache(), 'betrieb.kontoAufruf'));
    return 2;
  }
  const superAdmin = process.argv.includes('--superadmin');
  const eingabe = createKontoSchema.safeParse({
    login,
    displayName: argument('--name'),
    password: await passwortLesen(),
    isAdmin: superAdmin || process.argv.includes('--admin'),
    isSuperAdmin: superAdmin,
  });
  if (!eingabe.success) {
    klage(eingabe.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n'));
    return 2;
  }
  const konto = await legeKontoAn(eingabe.data, { username: 'cli', isSuperAdmin: true });
  await audit({
    username: 'cli',
    action: 'create',
    objectType: 'user_account',
    objectId: konto.login,
    after: konto,
  });
  // In the instance language: the operator at the terminal reads it (ADR 0592).
  sage(
    text(
      betriebsSprache(),
      konto.isAdmin ? 'betrieb.kontoAngelegtAdmin' : 'betrieb.kontoAngelegt',
      {
        login: konto.login,
      }
    )
  );
  return 0;
}

main()
  .then(async (code) => {
    await pool.end();
    process.exit(code);
  })
  .catch(async (err: unknown) => {
    klage(err instanceof AppError ? err.message : String(err));
    await pool.end();
    process.exit(1);
  });

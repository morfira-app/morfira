import type {
  OAuth2UserConnection,
  OAuth2UserStateRow,
  OAuth2UserStore,
} from '../../services/http-connectors/oauth2-user.js';

/**
 * The in-process store of the connections — for tests without a database (ADR 0442). The same rules
 * as `pgStore` (generation, renew only connected ones, `state` only for its admin);
 * `connector-oauth2-user-pg.test.ts` checks the SQL version. `ausfall` makes saving a
 * renewal fail (database gone).
 */
export interface TestSpeicher extends OAuth2UserStore {
  verbindungen: Map<number, OAuth2UserConnection>;
  states: Map<string, OAuth2UserStateRow>;
  schluessel: Map<number, string>;
  ausfall: boolean;
}

export function testSpeicher(): TestSpeicher {
  const verbindungen = new Map<number, OAuth2UserConnection>();
  const states = new Map<string, OAuth2UserStateRow>();
  const schluessel = new Map<number, string>();
  const s: TestSpeicher = {
    verbindungen,
    states,
    schluessel,
    ausfall: false,
    load(id) {
      const c = verbindungen.get(id);
      return Promise.resolve(c ? { ...c } : null);
    },
    connect(i) {
      const alt = verbindungen.get(i.connectorId);
      const generation = (alt?.generation ?? 0) + 1;
      verbindungen.set(i.connectorId, {
        connectorId: i.connectorId,
        generation,
        refreshCiphertext: i.refreshCiphertext,
        tokenUrl: i.tokenUrl,
        clientId: i.clientId,
        revocationUrl: i.revocationUrl,
        issuer: i.issuer,
        clientSecretRef: i.clientSecretRef,
        grantedScope: i.grantedScope,
        account: i.account,
        connectedBy: i.connectedBy,
        connectedAt: new Date().toISOString(),
        refreshedAt: null,
        status: 'connected',
        statusReason: null,
      });
      return Promise.resolve(generation);
    },
    saveRefresh(id, generation, ciphertext, scope) {
      if (s.ausfall) return Promise.reject(new Error('connection terminated unexpectedly'));
      const c = verbindungen.get(id);
      if (!c || c.generation !== generation || c.status !== 'connected') {
        return Promise.resolve(false);
      }
      if (ciphertext !== undefined) c.refreshCiphertext = ciphertext;
      if (scope !== undefined) c.grantedScope = scope;
      c.refreshedAt = new Date().toISOString();
      return Promise.resolve(true);
    },
    markReconnect(id, generation, reason) {
      const c = verbindungen.get(id);
      if (c && c.generation === generation) {
        c.status = 'reconnect_required';
        c.statusReason = reason;
      }
      return Promise.resolve();
    },
    remove(id) {
      const c = verbindungen.get(id) ?? null;
      verbindungen.delete(id);
      return Promise.resolve(c);
    },
    createState(row) {
      states.set(row.stateHash, { ...row, usedAt: null });
      return Promise.resolve();
    },
    rueckrufSchluessel(id) {
      if (!schluessel.has(id))
        schluessel.set(id, `schluessel-${id}-${Math.random().toString(36).slice(2)}`);
      return Promise.resolve(schluessel.get(id)!);
    },
    takeState(hash, username) {
      const r = states.get(hash);
      if (!r) return Promise.resolve({ ok: false as const, grund: 'state_unknown' as const });
      if (r.username !== username) {
        return Promise.resolve({ ok: false as const, grund: 'state_foreign' as const });
      }
      if (r.usedAt) return Promise.resolve({ ok: false as const, grund: 'state_used' as const });
      r.usedAt = new Date();
      return Promise.resolve({ ok: true as const, row: { ...r } });
    },
  };
  return s;
}

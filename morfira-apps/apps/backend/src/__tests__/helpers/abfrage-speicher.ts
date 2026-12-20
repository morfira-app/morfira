import type {
  AbfrageSpeicher,
  Einrichtung,
  ProtokollEintrag,
  StandZeile,
} from '../../services/workflows/abfrage/speicher.js';

/**
 * The in-memory store of the query trigger — for scenario tests with a controllable clock. It
 * reproduces what the Postgres store promises: lock with expiry, writing only with a valid lock
 * (fencing), runs and state **in one step** (an exception in the hook leaves both unchanged). Whether
 * the SQL version does the same is checked by `abfrage-trigger-pg.test.ts`.
 */
export interface Lauf {
  id: number;
  workflowId: number;
  startVars: Record<string, unknown>;
  status: 'pending' | 'running';
  verantwortlich: string | null;
}

export class SpeicherImSpeicher implements AbfrageSpeicher {
  stand = new Map<number, StandZeile>();
  laeufe: Lauf[] = [];
  protokoll: Array<ProtokollEintrag & { workflowId: number }> = [];
  workflows = new Map<number, { config: unknown; active: boolean }>();
  private naechsteId = 1;

  faellige(jetzt: Date) {
    const out = [];
    for (const [id, w] of this.workflows) {
      if (!w.active) continue;
      const s = this.stand.get(id);
      const frei = !s?.sperre || !s.gesperrtBis || s.gesperrtBis < jetzt;
      const faellig = !s || !s.naechsterAbruf || s.naechsterAbruf <= jetzt;
      const keinePause = !s?.pauseBis || s.pauseBis <= jetzt;
      if (frei && faellig && keinePause) out.push({ workflowId: id, triggerConfig: w.config });
    }
    return Promise.resolve(out);
  }

  /** Heartbeat and recovery live in the database — counted here, checked in the PG version. */
  aufraeumAufrufe = 0;
  aufraeumen() {
    this.aufraeumAufrufe += 1;
    return Promise.resolve({ geborgen: 0, verfallen: 0 });
  }

  mitAngelegtenLaeufen() {
    return Promise.resolve([
      ...new Set(
        this.laeufe
          .filter((l) => l.status === 'pending' && this.workflows.get(l.workflowId)?.active)
          .map((l) => l.workflowId)
      ),
    ]);
  }

  sperren(
    workflowId: number,
    token: string,
    jetzt: Date,
    bis: Date,
    neu: { abdruck: string; einrichtung: Einrichtung }
  ) {
    let s = this.stand.get(workflowId);
    if (!s) {
      s = {
        workflowId,
        abdruck: neu.abdruck,
        einrichtung: neu.einrichtung,
        marke: null,
        folge: null,
        folgeArt: null,
        gesehen: [],
        letzterAbruf: null,
        naechsterAbruf: null,
        letzterErfolg: null,
        fehlerArt: null,
        fehler: null,
        fehlerGegenstelle: null,
        fehlerInFolge: 0,
        pauseBis: null,
        hinweis: null,
        zugestellt: 0,
        abrufe: 0,
        sperre: null,
        gesperrtBis: null,
      };
      this.stand.set(workflowId, s);
    }
    if (s.sperre && s.gesperrtBis && s.gesperrtBis >= jetzt) return Promise.resolve(null);
    // (The orphaned lock of a dead process is only detected by the database version.)
    s.sperre = token;
    s.gesperrtBis = bis;
    return Promise.resolve(structuredClone(s));
  }

  angelegteLaeufe(workflowId: number) {
    return Promise.resolve(
      this.laeufe.filter((l) => l.workflowId === workflowId && l.status === 'pending').length
    );
  }

  async abschliessen(
    workflowId: number,
    token: string,
    a: Parameters<AbfrageSpeicher['abschliessen']>[2]
  ) {
    const s = this.stand.get(workflowId);
    if (!s || s.sperre !== token) return null;
    // "Transaction": prepare everything first, the hook can crash in between.
    const neue = a.laeufe.map((startVars, i) => ({
      id: this.naechsteId + i,
      workflowId,
      startVars: structuredClone(startVars),
      status: 'pending' as const,
      verantwortlich: a.verantwortlich,
    }));
    if (a.haken) await a.haken('nach_laeufen');
    this.naechsteId += neue.length;
    this.laeufe.push(...neue);
    Object.assign(s, {
      abdruck: a.stand.abdruck,
      einrichtung: a.stand.einrichtung,
      marke: a.stand.marke,
      folge: a.stand.folge,
      folgeArt: a.stand.folgeArt,
      gesehen: structuredClone(a.stand.gesehen),
      letzterAbruf: a.stand.letzterAbruf,
      naechsterAbruf: a.stand.naechsterAbruf,
      letzterErfolg: a.stand.letzterErfolg ?? s.letzterErfolg,
      fehlerArt: a.stand.fehlerArt,
      fehler: a.stand.fehler,
      fehlerGegenstelle: a.stand.fehlerGegenstelle,
      fehlerInFolge: a.stand.fehlerInFolge,
      pauseBis: a.stand.pauseBis,
      hinweis: a.stand.hinweis,
      zugestellt: s.zugestellt + a.stand.zugestellt,
      abrufe: s.abrufe + 1,
      sperre: null,
      gesperrtBis: null,
    });
    this.protokoll.push({ ...a.protokoll, workflowId });
    return neue.map((l) => l.id);
  }

  /** What the runs of a workflow had delivered — the ID per element. */
  zugestellt(workflowId: number, feld = 'key'): string[] {
    return this.laeufe
      .filter((l) => l.workflowId === workflowId)
      .flatMap((l) => {
        const v = l.startVars;
        const items = Array.isArray(v['items']) ? (v['items'] as unknown[]) : [v['item']];
        return items.map((i) => String((i as Record<string, unknown>)[feld]));
      });
  }
}

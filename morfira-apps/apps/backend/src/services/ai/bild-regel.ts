import type { DataLocation, FileAction, PiiAction } from '@morfira/builder-shared';
import {
  connectionDataLocation,
  connectionFileAction,
  connectionPiiAction,
  type LlmConnection,
} from './llm-connections.js';
import type { LlmAgentParams } from './providers/types.js';

/**
 * **May a screenshot go to this connection?** (First built for the test bench, ADR 0481, moved
 * here with ADR 0490.)
 *
 * A screenshot shows records, and no text filter reads an image. Therefore one goes only to
 * a connection that does **not** handle personal-data patterns — local or switched off by the
 * admin (`piiAction: off`) — **and** accepts files (`fileAction: allow`). This is stricter
 * than the file rule of the facade (ADR 0256), which lets an image through already at `allow`: where a
 * text filter is switched on, the operator wants the data protected. There is no switch of its own —
 * it is turned off via the PII protection or the file rule of the connection.
 *
 * One place for three users: the image verdict of the test bench (`sicht-urteil.ts`), the tool
 * `look_at_page` (via `bild-an-modell.ts`) and the facade, which as a second wall removes every tool image
 * that must not go out under this rule (`bildSchranke`).
 */
export interface BildEntscheid {
  erlaubt: boolean;
  /** Why not — a sentence that appears in the report and the tool response. */
  grund?: string;
  datenort: DataLocation;
  piiAktion: PiiAction;
  dateiAktion: FileAction;
}

export function bildRegel(connection: LlmConnection): BildEntscheid {
  const datenort = connectionDataLocation(connection).location;
  const piiAktion = connectionPiiAction(connection, datenort).action;
  const dateiAktion = connectionFileAction(connection, datenort).action;
  const basis = { datenort, piiAktion, dateiAktion };
  if (piiAktion !== 'off') {
    return {
      erlaubt: false,
      grund: `PII protection of the connection "${connection.slug}" is on (${piiAktion}) — a screenshot cannot be filtered, so none goes out.`,
      ...basis,
    };
  }
  if (dateiAktion !== 'allow') {
    return {
      erlaubt: false,
      grund: `The connection "${connection.slug}" accepts no images (files: ${dateiAktion}).`,
      ...basis,
    };
  }
  return { erlaubt: true, ...basis };
}

/** What takes the place of a tool image that must not go out. */
export function bildZurueckgehalten(n: number, grund: string): string {
  return `\n\n[${n === 1 ? 'One screenshot was' : `${n} screenshots were`} withheld by the platform: ${grund}]`;
}

/**
 * The second wall at the choke point (`createMessage`): images in tool results go
 * out only if `bildRegel` allows it for **this** connection. The tool asks the same rule
 * beforehand and then does not photograph at all; only what changed between tool and
 * call lands here (connection switched, protection switched on, different model). Instead of
 * an abort, a sentence on the result — the run continues, the model knows why it sees no image.
 */
export function bildSchranke(
  connection: LlmConnection,
  params: LlmAgentParams
): { params: LlmAgentParams; entfernt: number } {
  let gesamt = 0;
  for (const m of params.messages) {
    if ('toolResults' in m) for (const r of m.toolResults) gesamt += r.images?.length ?? 0;
  }
  if (gesamt === 0) return { params, entfernt: 0 };
  const regel = bildRegel(connection);
  if (regel.erlaubt) return { params, entfernt: 0 };
  const grund = regel.grund ?? 'not allowed';
  return {
    entfernt: gesamt,
    params: {
      ...params,
      messages: params.messages.map((m) => {
        if (!('toolResults' in m)) return m;
        return {
          ...m,
          toolResults: m.toolResults.map((r) => {
            const n = r.images?.length ?? 0;
            if (n === 0) return r;
            return {
              toolUseId: r.toolUseId,
              ...(r.isError ? { isError: true } : {}),
              content: r.content + bildZurueckgehalten(n, grund),
            };
          }),
        };
      }),
    },
  };
}

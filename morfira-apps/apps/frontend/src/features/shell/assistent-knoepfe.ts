/**
 * Which assistant buttons the shell shows (ADR 0605).
 *
 * - **My assistant** belongs to the person: visible where the operator allows it — and always for
 *   admins, because that is where they switch it on (ADR 0547).
 * - **One bar:** with the switch on, its bar is the only button; the open app's user assistant
 *   answers there under the scope “this app” (only if it can answer: views, knowledge or actions).
 * - **Without the switch** the app's own assistant button stays as before (ADR 0101).
 */
export function assistentKnoepfe(o: {
  aiEnabled: boolean;
  angemeldet: boolean;
  istAdmin: boolean;
  /** `assistent.erlaubt` — the operator's switch. */
  erlaubt: boolean;
  /** Can the open app's user assistant answer anything (views, knowledge, actions)? */
  appAssistentKann: boolean;
}): { meinAssistent: boolean; appAssistent: boolean; appBezug: boolean } {
  const eineLeiste = o.aiEnabled && o.angemeldet && o.erlaubt;
  return {
    meinAssistent: o.aiEnabled && o.angemeldet && (o.erlaubt || o.istAdmin),
    appAssistent: o.appAssistentKann && !eineLeiste,
    appBezug: eineLeiste && o.appAssistentKann,
  };
}

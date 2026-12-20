/**
 * The business rejection of a run (step `reject`, ADR 0387).
 *
 * Not a technical error: the data is fine, the rule says "no". The engine recognizes the
 * class, rolls back and ends the run with `status: 'rejected'` — `onError: skip/retry` do not
 * apply (repeating a rejection changes nothing, skipping it cancels the rule). A
 * `try` step, on the other hand, catches it like any error of a sub-action: the surrounding flow may
 * decide what to do with a "no".
 */
export class ActionRejection extends Error {
  readonly field: string | undefined;

  constructor(message: string, field?: string) {
    super(message);
    this.name = 'ActionRejection';
    this.field = field;
  }
}

import { readVarPath } from '../var-path.js';

/**
 * Fetches the contract from the variables. `sourceKey` may be a path (`rechnung.0.bt`): a
 * `query` returns rows, and the JSON sits in a column of the first one. Text is read as JSON —
 * so a column that delivers the JSON as `text` instead of `json` works too.
 */
export function invoiceDataFromVars(vars: Record<string, unknown>, sourceKey: string): unknown {
  const value = readVarPath(vars, sourceKey);
  if (value === undefined || value === null) {
    throw new Error(
      `e_invoice: vars.${sourceKey} is empty — point sourceKey at the invoice JSON (e.g. 'rechnung.0.bt' after a query)`
    );
  }
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as unknown;
    } catch {
      throw new Error(`e_invoice: vars.${sourceKey} is text but not JSON`);
    }
  }
  if (Array.isArray(value)) {
    throw new Error(
      `e_invoice: vars.${sourceKey} is a list of ${value.length} rows — point sourceKey at one invoice (e.g. '${sourceKey}.0.<column>')`
    );
  }
  return value;
}

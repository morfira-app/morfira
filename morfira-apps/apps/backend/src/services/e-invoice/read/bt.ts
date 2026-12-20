/**
 * The read invoice as a flat object by BT numbers (ADR 0319) — the same keys as the generator's
 * contract (ADR 0315), so that an app can treat outgoing and incoming invoices alike. Additional
 * keys carry what only a foreign invoice brings (totals BG-22, full breakdown BG-23, BG-27/28 per
 * line, payment card …). Scheme identifiers are, as in the contract, under `<BT>-1` (`BT-29-1`); file
 * name and type of an embedded attachment under `BT-125-1/-2`.
 */

export type BtValue = string | number | BtObject[];
export interface BtObject {
  [key: string]: BtValue;
}

/**
 * Amounts, quantities and rates are numbers — in the XML they are decimal text (`100.00` in one
 * syntax, `100` in the other). As numbers, UBL and CII of the same invoice are equal, and an
 * app continues computing without a detour. EN 16931 allows at most four decimal places (prices); a
 * floating-point number holds that exactly.
 */
const NUMERIC = new Set(
  [
    92, 93, 94, 96, 99, 100, 101, 103, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117,
    119, 129, 131, 136, 137, 138, 141, 142, 143, 146, 147, 148, 149, 152,
  ].map((n) => `BT-${n}`)
);

export function put(o: BtObject, key: string | undefined, value: string | undefined): void {
  if (!key || value === undefined || value === '' || o[key] !== undefined) return;
  if (NUMERIC.has(key)) {
    const n = Number(value);
    o[key] = Number.isFinite(n) ? n : value;
  } else {
    o[key] = value;
  }
}

/**
 * A BT that the standard lets repeat but that the contract has just once (seller identifier BT-29,
 * classification BT-158): the first value is under the key itself, each further one in the list
 * `<BT>*` — so the contract's key stays a text, and nothing is lost.
 */
export function putRepeated(
  o: BtObject,
  key: string,
  values: Array<{ value: string | undefined; scheme?: string | undefined }>
): void {
  const present = values.filter((v) => v.value !== undefined && v.value !== '');
  const [first, ...rest] = present;
  if (!first) return;
  put(o, key, first.value);
  put(o, `${key}-1`, first.scheme);
  if (rest.length) {
    o[`${key}*`] = rest.map((v) => {
      const x: BtObject = {};
      put(x, key, v.value);
      put(x, `${key}-1`, v.scheme);
      return x;
    });
  }
}

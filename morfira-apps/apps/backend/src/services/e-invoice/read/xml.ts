import { XMLParser } from 'fast-xml-parser';

/**
 * Read the XML of a **foreign** e-invoice (ADR 0319) — and record what of it was read.
 *
 * **Foreign input:** an incoming invoice arrives by mail, from a folder or an upload.
 * Hence: no DOCTYPE declaration (XRechnung, EN 16931 and Factur-X need none; with one come
 * entity bombs and external references), a size limit, and only the five predefined
 * entities are resolved.
 *
 * **Namespaces:** prefixes are freely selectable (`ram:`, `cbc:` or none at all). Reading goes by the
 * local name; the syntax is decided by the namespace of the root element, not its prefix.
 *
 * **What was read:** every element with text that a reader queries is marked. What remains is
 * what the invoice says and the suite does not understand — the measure for spike V2 and in the result
 * a hint, instead of silently disappearing.
 */

/** Largest XML that is read. Embedded attachments (BT-125, base64) make an XRechnung large. */
export const MAX_EINVOICE_XML_BYTES = 30 * 1024 * 1024;

export interface XNode {
  [key: string]: XNode[] | string | undefined;
  '#text'?: string;
}

export class XmlReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'XmlReadError';
  }
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true,
  isArray: (_name, _path, _isLeaf, isAttribute) => !isAttribute,
  alwaysCreateTextNode: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  processEntities: true,
  htmlEntities: false,
  ignoreDeclaration: true,
  ignorePiTags: true,
});

export interface ParsedXml {
  /** Local name of the root element (`CrossIndustryInvoice`, `Invoice`, `CreditNote` …). */
  root: string;
  /** Namespace of the root element (`xmlns` or the namespace of its prefix). */
  namespace: string | null;
  node: XNode;
}

export function parseXml(bytes: Buffer): ParsedXml {
  if (bytes.length > MAX_EINVOICE_XML_BYTES) {
    throw new XmlReadError(`the XML is larger than ${MAX_EINVOICE_XML_BYTES} bytes`);
  }
  const text = bytes.toString('utf8').replace(/^\uFEFF/, '');
  if (/<!DOCTYPE/i.test(text.slice(0, 4096)) || /<!ENTITY/i.test(text)) {
    throw new XmlReadError('the XML declares a DOCTYPE or entities — not allowed in an e-invoice');
  }
  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(text, true) as Record<string, unknown>;
  } catch (err) {
    throw new XmlReadError(
      `the XML is not well-formed: ${String((err as Error)?.message ?? err).slice(0, 200)}`
    );
  }
  const rootName = Object.keys(doc).find((k) => !k.startsWith('?') && !k.startsWith('#'));
  const rootList = rootName ? (doc[rootName] as XNode[] | undefined) : undefined;
  const node = rootList?.[0];
  if (!rootName || !node) throw new XmlReadError('the XML has no root element');
  return { root: rootName, namespace: rootNamespace(text), node };
}

/**
 * Namespace of the root element, read from its start tag: `removeNSPrefix` throws away the
 * `xmlns` declarations. If the root does not declare its prefix itself, it is not an e-invoice.
 */
function rootNamespace(text: string): string | null {
  const body = text.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->/g, '');
  const tag =
    /<(?:([A-Za-z_][\w.-]*):)?[A-Za-z_][\w.-]*((?:\s+[^\s=>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/.exec(
      body
    );
  if (!tag) return null;
  const prefix = tag[1];
  const attrs = tag[2] ?? '';
  const re = prefix
    ? new RegExp(`xmlns:${prefix.replace(/[.-]/g, '\\$&')}\\s*=\\s*["']([^"']*)["']`)
    : /xmlns\s*=\s*["']([^"']*)["']/;
  return re.exec(attrs)?.[1] ?? null;
}

/** Reads paths from the tree and remembers every element whose text was queried. */
export class XReader {
  private readonly seen = new Set<XNode>();

  /** All nodes under the path (local names), across all repetitions of each level. */
  all(node: XNode | undefined, ...path: string[]): XNode[] {
    let level: XNode[] = node ? [node] : [];
    for (const name of path) {
      level = level.flatMap((n) => (Array.isArray(n[name]) ? (n[name] as XNode[]) : []));
    }
    return level;
  }

  one(node: XNode | undefined, ...path: string[]): XNode | undefined {
    return this.all(node, ...path)[0];
  }

  /** Text of the first node under the path — empty counts as missing. Marks the node as read. */
  text(node: XNode | undefined, ...path: string[]): string | undefined {
    const target = path.length ? this.one(node, ...path) : node;
    if (!target) return undefined;
    this.seen.add(target);
    const value = target['#text'];
    return value === undefined || value === '' ? undefined : value;
  }

  /** Attribute of a node (attributes do not count toward coverage). */
  attr(node: XNode | undefined, name: string): string | undefined {
    const value = node?.[`@${name}`];
    return typeof value === 'string' && value !== '' ? value : undefined;
  }

  /** Marks a node as read without needing its text (e.g. `TypeCode` = `VAT`). */
  touch(node: XNode | undefined, ...path: string[]): void {
    for (const n of path.length ? this.all(node, ...path) : node ? [node] : []) this.seen.add(n);
  }

  /** Paths of all elements with text that no reader has queried. */
  unread(root: XNode, rootName: string): string[] {
    const out: string[] = [];
    const walk = (node: XNode, path: string) => {
      const text = node['#text'];
      if (text !== undefined && text !== '' && !this.seen.has(node)) out.push(path);
      for (const [key, value] of Object.entries(node)) {
        if (key.startsWith('@') || key === '#text' || !Array.isArray(value)) continue;
        value.forEach((child, i) =>
          walk(child, `${path}/${key}${value.length > 1 ? `[${i + 1}]` : ''}`)
        );
      }
    };
    walk(root, rootName);
    return out;
  }
}

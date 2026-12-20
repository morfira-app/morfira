import type { EInvoiceFormat } from '@morfira/zod-schemas';

/**
 * What makes up a format — the one place where mapping, pre-check and generation look,
 * instead of splitting the name (`endsWith('cii')` held only as long as every format was named that way).
 *
 * ZUGFeRD (ADR 0318) is **CII in a PDF/A-3**: the XML follows the same rules as `cii`
 * or `xrechnung-cii` (hence the same syntax and the same transformations A1/A4), except that it is
 * delivered embedded — as `factur-x.xml` or, for the XRechnung variant,
 * `xrechnung.xml` (spike V1, A7; receiving in phase 3 looks for both names).
 */
export interface EInvoiceFormatTraits {
  /** Format name of the library `@e-invoice-eu/core`. */
  library: string;
  syntax: 'cii' | 'ubl';
  /** With the German additional rules (CIUS XRechnung, BR-DE-*). */
  xrechnung: boolean;
  /** Name of the embedded XML — only for PDF formats. */
  embeddedXml?: 'factur-x.xml' | 'xrechnung.xml';
}

export const E_INVOICE_FORMAT_TRAITS: Record<EInvoiceFormat, EInvoiceFormatTraits> = {
  'xrechnung-cii': { library: 'XRECHNUNG-CII', syntax: 'cii', xrechnung: true },
  'xrechnung-ubl': { library: 'XRECHNUNG-UBL', syntax: 'ubl', xrechnung: true },
  cii: { library: 'CII', syntax: 'cii', xrechnung: false },
  zugferd: {
    library: 'Factur-X-EN16931',
    syntax: 'cii',
    xrechnung: false,
    embeddedXml: 'factur-x.xml',
  },
  'zugferd-xrechnung': {
    library: 'Factur-X-XRechnung',
    syntax: 'cii',
    xrechnung: true,
    embeddedXml: 'xrechnung.xml',
  },
};

export const formatTraits = (format: EInvoiceFormat): EInvoiceFormatTraits =>
  E_INVOICE_FORMAT_TRAITS[format];

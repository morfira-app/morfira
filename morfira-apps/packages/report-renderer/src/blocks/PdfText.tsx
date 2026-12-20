import { Text, View } from '@react-pdf/renderer';
import type { ComponentProps } from 'react';

/** The style of a shell — applies to `Text` as well (there only SVG is added, which nobody uses here). */
type TextStyle = NonNullable<ComponentProps<typeof View>['style']>;

/**
 * Text that tolerates line breaks without pulling a foreign font into the PDF (ADR 0321).
 *
 * For the character `\n` the embedded report font has no glyph; react-pdf falls back to
 * Helvetica for it — one of the 14 standard fonts that a PDF only names. A multi-line address
 * was enough, and the report was no longer suitable as a ZUGFeRD visual part (`PDFA-6.2.11.4.1`). Multi-line
 * text is therefore set as lines: a shell with the text's style (font size, color,
 * alignment are inherited by the lines), inside it a separate text per line. Single-line text stays as it was.
 */
export default function PdfText({ style, children }: { style: TextStyle; children: string }) {
  if (!children.includes('\n')) return <Text style={style}>{children}</Text>;
  return (
    <View style={style}>
      {children.split(/\r?\n/).map((zeile, i) => (
        // An empty line keeps its height through a non-breaking space.
        <Text key={i}>{zeile === '' ? ' ' : zeile}</Text>
      ))}
    </View>
  );
}

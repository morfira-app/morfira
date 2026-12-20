import { resolveStr, type BlockOf, type BlockViewProps } from './shared.js';
import PdfText from './PdfText.js';

/** `text` — running text with optional markup. */
export default function TextBlock({ block, ctx, locale }: BlockViewProps<BlockOf<'text'>>) {
  const text = resolveStr(block.content, ctx, locale);
  return (
    <PdfText
      style={{
        fontSize: block.fontSize,
        fontWeight: block.bold ? 'bold' : 'normal',
        fontStyle: block.italic ? 'italic' : 'normal',
        textAlign: block.align,
        color: block.color,
        marginBottom: 4,
      }}
    >
      {text}
    </PdfText>
  );
}

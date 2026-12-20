import { HEADING_SIZE, resolveStr, type BlockOf, type BlockViewProps } from './shared.js';
import PdfText from './PdfText.js';

/** `heading` — heading in one of three levels. */
export default function HeadingBlock({ block, ctx, locale }: BlockViewProps<BlockOf<'heading'>>) {
  const text = resolveStr(block.content, ctx, locale);
  return (
    <PdfText
      style={{
        fontSize: HEADING_SIZE[block.level],
        fontWeight: 'bold',
        textAlign: block.align,
        color: block.color,
        marginBottom: 6,
      }}
    >
      {text}
    </PdfText>
  );
}

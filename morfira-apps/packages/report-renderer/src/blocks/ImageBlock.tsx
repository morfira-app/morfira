import { Image, Text, View } from '@react-pdf/renderer';

import type { ReportImageFailure } from '../types.js';
import { alignToFlex, resolveStr, type BlockOf, type BlockViewProps } from './shared.js';

const FAILURE_TEXT: Record<ReportImageFailure, { de: string; en: string }> = {
  blocked: { de: 'Adresse nicht erlaubt', en: 'address not allowed' },
  unreachable: { de: 'nicht erreichbar', en: 'not reachable' },
  format: { de: 'nur PNG oder JPEG', en: 'PNG or JPEG only' },
  missing: { de: 'Ressource nicht gefunden', en: 'resource not found' },
};

/**
 * `image` — image from a (token-resolvable) address; an empty address renders nothing.
 *
 * With preloaded images (`images`, server, ADR 0170) the block shows **only** those — the
 * template's address then never reaches `@react-pdf`. An image that was not allowed to be loaded
 * or could not be becomes a visible placeholder instead of a crash or a silent gap.
 */
export default function ImageBlock({
  block,
  ctx,
  locale,
  palette,
  images,
}: BlockViewProps<BlockOf<'image'>>) {
  let src: string;
  if (images) {
    const loaded = images[block.id];
    if (!loaded) return <View />;
    if ('failure' in loaded) {
      const reason = FAILURE_TEXT[loaded.failure];
      const de = locale.startsWith('de');
      return (
        <View
          style={{
            flexDirection: 'row',
            justifyContent: alignToFlex(block.align),
            marginBottom: 6,
          }}
        >
          <View
            style={{
              borderWidth: 1,
              borderStyle: 'dashed',
              borderColor: palette.muted,
              padding: 6,
              ...(block.width ? { width: block.width } : {}),
            }}
          >
            <Text style={{ fontSize: 8, color: palette.muted }}>
              {de ? `Bild nicht verfügbar (${reason.de})` : `Image unavailable (${reason.en})`}
            </Text>
          </View>
        </View>
      );
    }
    src = loaded.src;
  } else {
    src = resolveStr(block.src, ctx, locale);
  }
  if (!src) return <View />;
  return (
    <View
      style={{ flexDirection: 'row', justifyContent: alignToFlex(block.align), marginBottom: 6 }}
    >
      <Image
        src={src}
        style={{
          ...(block.width ? { width: block.width } : {}),
          ...(block.height ? { height: block.height } : {}),
        }}
      />
    </View>
  );
}

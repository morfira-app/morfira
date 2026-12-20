import { View } from '@react-pdf/renderer';

/** `pageBreak` — forces a new page at this point. */
export default function PageBreakBlock() {
  return <View break />;
}

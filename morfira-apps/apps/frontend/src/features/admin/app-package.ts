import { Unzip, UnzipInflate, strFromU8 } from 'fflate';
import type { AppBundle } from '@morfira/zod-schemas';

/** Header of an app package with data (ADR 0241): format, tables and row counts. */
export interface PackageManifest {
  format: 'morfira-app-package';
  version: number;
  exportedAt: string;
  app: { slug: string; name: string };
  tables: Array<{ collection: string; rows: number }>;
}

/** Is the chosen file a package (ZIP) rather than a JSON bundle? */
export function isPackageFile(file: File): boolean {
  return file.name.toLowerCase().endsWith('.zip') || file.type === 'application/zip';
}

/**
 * Reads only the header of a package — `manifest.json` and `bundle.json` are at the front. The rest (the
 * data, possibly hundreds of MB) stays unread; the preview does not need it.
 */
export async function readPackageHead(
  file: File
): Promise<{ manifest: PackageManifest; bundle: AppBundle }> {
  let manifest: PackageManifest | null = null;
  let bundle: AppBundle | null = null;
  const unzip = new Unzip();
  unzip.register(UnzipInflate);
  unzip.onfile = (entry) => {
    if (entry.name !== 'manifest.json' && entry.name !== 'bundle.json') return;
    const parts: Uint8Array[] = [];
    entry.ondata = (err, data, final) => {
      if (err) throw err;
      parts.push(data);
      if (!final) return;
      const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) {
        all.set(p, at);
        at += p.length;
      }
      const json: unknown = JSON.parse(strFromU8(all));
      if (entry.name === 'manifest.json') manifest = json as PackageManifest;
      else bundle = json as AppBundle;
    };
    entry.start();
  };
  const reader = file.stream().getReader();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      unzip.push(value);
      if (manifest && bundle) break;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const m = manifest as PackageManifest | null;
  if (!m || m.format !== 'morfira-app-package' || !bundle) {
    throw new Error('not-a-package');
  }
  return { manifest: m, bundle };
}

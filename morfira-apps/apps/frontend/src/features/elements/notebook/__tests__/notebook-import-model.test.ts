// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  RETRIES,
  canUndo,
  defaultImportFolder,
  isActive,
  partsOf,
  percent,
  uploadInParts,
  vaultName,
} from '../notebook-import-model.js';

/**
 * Import of a vault (ADR 0503): name, chunks, progress — and the upload that waits at the throttle
 * (429) instead of giving up. Every rule with a counter-check.
 */

describe('Name und Zielordner', () => {
  it('der Name kommt aus der Datei, ohne Endung und Pfad', () => {
    expect(vaultName('Mein Vault.zip')).toBe('Mein Vault');
    expect(vaultName('C:\\\\Daten\\\\Wissen.ZIP')).toBe('Wissen');
    expect(vaultName('.zip')).toBe('Vault');
    expect(vaultName('Joplin.jex')).toBe('Joplin');
    expect(vaultName('Baustelle.enex')).toBe('Baustelle');
  });

  it('der Zielordner ist Import/<Name>, ein Schrägstrich macht keinen zweiten Ordner', () => {
    expect(defaultImportFolder('Wissen')).toBe('Import/Wissen');
    expect(defaultImportFolder('a/b')).toBe('Import/a_b');
  });
});

describe('Stücke und Fortschritt', () => {
  it('teilt lückenlos und ohne Überlappung, das letzte Stück ist kürzer', () => {
    expect(partsOf(10, 4)).toEqual([
      [0, 4],
      [4, 8],
      [8, 10],
    ]);
    expect(partsOf(8, 4)).toEqual([
      [0, 4],
      [4, 8],
    ]);
    expect(partsOf(0, 4)).toEqual([]);
  });

  it('Prozent bleiben zwischen 0 und 100', () => {
    expect(percent(1, 3)).toBe(33);
    expect(percent(5, 0)).toBe(0);
    expect(percent(7, 5)).toBe(100);
  });

  it('abgefragt wird nur, solange im Hintergrund etwas läuft', () => {
    expect(isActive('preparing')).toBe(true);
    expect(isActive('running')).toBe(true);
    expect(isActive('ready')).toBe(false);
    expect(isActive('done')).toBe(false);
  });

  it('rückgängig gibt es für jeden Lauf, in dem Notizen entstanden sein können', () => {
    for (const status of ['done', 'failed', 'cancelled', 'interrupted'] as const) {
      expect(canUndo({ status })).toBe(true);
    }
    for (const status of ['uploading', 'ready', 'running', 'undone', 'discarded'] as const) {
      expect(canUndo({ status })).toBe(false);
    }
  });
});

const fehler = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status });

describe('Hochladen in Stücken', () => {
  const datei = new Blob(['abcdefghij']);

  it('sendet in Reihenfolge und meldet den Fortschritt', async () => {
    const gesendet: [number, string][] = [];
    const fortschritt: number[] = [];
    const ende = await uploadInParts(datei, 4, {
      send: async (i, part) => {
        gesendet.push([i, await part.text()]);
      },
      sleep: () => Promise.resolve(),
      onProgress: (s) => fortschritt.push(s),
    });
    expect(ende).toBe('done');
    expect(gesendet).toEqual([
      [0, 'abcd'],
      [1, 'efgh'],
      [2, 'ij'],
    ]);
    expect(fortschritt).toEqual([4, 8, 10]);
  });

  it('wartet an der Drossel und schickt dasselbe Stück noch einmal', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(fehler(429))
      .mockRejectedValueOnce(fehler(429))
      .mockResolvedValue(undefined);
    const sleep = vi.fn().mockResolvedValue(undefined);
    await uploadInParts(datei, 4, { send, sleep });
    expect(send.mock.calls.map((c) => c[0])).toEqual([0, 0, 0, 1, 2]);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it('Gegenprobe: jeder andere Fehler bricht sofort ab, ohne zu warten', async () => {
    const send = vi.fn().mockRejectedValue(fehler(413));
    const sleep = vi.fn().mockResolvedValue(undefined);
    await expect(uploadInParts(datei, 4, { send, sleep })).rejects.toThrow('HTTP 413');
    expect(send).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('auch die Drossel hat ein Ende', async () => {
    const send = vi.fn().mockRejectedValue(fehler(429));
    await expect(uploadInParts(datei, 4, { send, sleep: () => Promise.resolve() })).rejects.toThrow(
      'HTTP 429'
    );
    expect(send).toHaveBeenCalledTimes(RETRIES + 1);
  });

  it('ein Abbruch hält nach dem aktuellen Stück an', async () => {
    let stop = false;
    const send = vi.fn().mockImplementation(() => {
      stop = true;
      return Promise.resolve();
    });
    const ende = await uploadInParts(datei, 4, {
      send,
      sleep: () => Promise.resolve(),
      aborted: () => stop,
    });
    expect(ende).toBe('aborted');
    expect(send).toHaveBeenCalledTimes(1);
  });
});

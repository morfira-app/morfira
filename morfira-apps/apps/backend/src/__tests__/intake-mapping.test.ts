import { describe, it, expect } from 'vitest';
import { intakeToResources } from '../services/intake/mapping.js';
import type { IntakeMessage } from '../services/intake/types.js';
import { attachmentMimeFor } from '../services/resource-storage.js';

const ALLOWED = ['text/plain', 'application/pdf', 'image/png'];
const mimeFor = (m: string): string | undefined => (ALLOWED.includes(m) ? m : undefined);

function msg(over: Partial<IntakeMessage> = {}): IntakeMessage {
  return {
    uid: 1,
    messageId: 'm1',
    from: 'a@b.example',
    subject: 'Rechnung 2026',
    date: '2026-07-01T00:00:00.000Z',
    text: 'Hallo',
    attachments: [],
    ...over,
  };
}

describe('intakeToResources', () => {
  it('turns a non-empty body into a text/plain resource named from the subject', () => {
    const { resources: res } = intakeToResources(msg(), { mimeFor });
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({ kind: 'body', mimeType: 'text/plain', filename: 'Rechnung 2026.txt' });
    expect(res[0]!.bytes.toString('utf-8')).toBe('Hallo');
  });

  it('skips the body when it is empty/whitespace', () => {
    const { resources: res } = intakeToResources(msg({ text: '   ' }), { mimeFor });
    expect(res).toHaveLength(0);
  });

  it('keeps allowed attachments and reports disallowed ones instead of dropping them silently', () => {
    const { resources: res, skipped } = intakeToResources(
      msg({
        text: '',
        attachments: [
          { filename: 'scan.pdf', mimeType: 'application/pdf', bytes: Buffer.from('pdf') },
          { filename: 'evil.exe', mimeType: 'application/x-msdownload', bytes: Buffer.from('x') },
        ],
      }),
      { mimeFor }
    );
    expect(res).toHaveLength(1);
    expect(res[0]).toMatchObject({ kind: 'attachment', filename: 'scan.pdf', mimeType: 'application/pdf' });
    expect(skipped).toEqual([
      { filename: 'evil.exe', mimeType: 'application/x-msdownload', reason: 'type' },
    ]);
  });

  it('applies a narrower per-channel whitelist on top of the platform rule', () => {
    const { resources: res, skipped } = intakeToResources(
      msg({
        text: '',
        attachments: [
          { filename: 'scan.pdf', mimeType: 'application/pdf', bytes: Buffer.from('pdf') },
          { filename: 'photo.png', mimeType: 'image/png', bytes: Buffer.from('png') },
        ],
      }),
      { mimeFor, mimeWhitelist: ['image/png'] }
    );
    expect(res.map((r) => r.mimeType)).toEqual(['image/png']);
    expect(skipped).toEqual([{ filename: 'scan.pdf', mimeType: 'application/pdf', reason: 'channel' }]);
  });

  it('generates a filename for an attachment without one', () => {
    const { resources: res } = intakeToResources(
      msg({
        text: '',
        attachments: [{ filename: '', mimeType: 'application/pdf', bytes: Buffer.from('pdf') }],
      }),
      { mimeFor }
    );
    expect(res[0]!.filename).toBe('anhang.pdf');
  });

  // ADR 0312: An e-invoice arrives as XML — until then it silently fell through here.
  describe('mit der Plattform-Regel (attachmentMimeFor)', () => {
    const xrechnung = Buffer.from('<?xml version="1.0"?><ubl:Invoice/>');

    it('übernimmt XML unter beiden üblichen Typen', () => {
      const { resources, skipped } = intakeToResources(
        msg({
          text: '',
          attachments: [
            { filename: 'xrechnung.xml', mimeType: 'application/xml', bytes: xrechnung },
            { filename: 'zugferd.xml', mimeType: 'text/xml', bytes: xrechnung },
          ],
        }),
        { mimeFor: attachmentMimeFor }
      );
      expect(resources.map((r) => r.mimeType)).toEqual(['application/xml', 'text/xml']);
      expect(skipped).toEqual([]);
    });

    it('nimmt bei application/octet-stream die Endung und benennt namenlose XML-Anhänge', () => {
      const { resources } = intakeToResources(
        msg({
          text: '',
          attachments: [
            { filename: 'Rechnung_4711.XML', mimeType: 'application/octet-stream', bytes: xrechnung },
            { filename: '', mimeType: 'application/xml', bytes: xrechnung },
          ],
        }),
        { mimeFor: attachmentMimeFor }
      );
      expect(resources.map((r) => [r.filename, r.mimeType])).toEqual([
        ['Rechnung_4711.XML', 'application/xml'],
        ['anhang.xml', 'application/xml'],
      ]);
    });

    it('deutet einen ausdrücklich fremden Typ nicht über die Endung um', () => {
      const { resources, skipped } = intakeToResources(
        msg({
          text: '',
          attachments: [{ filename: 'rechnung.pdf', mimeType: 'text/html', bytes: Buffer.from('<p>') }],
        }),
        { mimeFor: attachmentMimeFor }
      );
      expect(resources).toEqual([]);
      expect(skipped).toEqual([{ filename: 'rechnung.pdf', mimeType: 'text/html', reason: 'type' }]);
    });

    it('lässt eine Kanal-Liste mit dem gesendeten Typ gelten, auch wenn die Endung entschied', () => {
      const { resources } = intakeToResources(
        msg({
          text: '',
          attachments: [{ filename: 'r.xml', mimeType: 'application/octet-stream', bytes: xrechnung }],
        }),
        { mimeFor: attachmentMimeFor, mimeWhitelist: ['application/xml'] }
      );
      expect(resources.map((r) => r.mimeType)).toEqual(['application/xml']);
    });
  });
});

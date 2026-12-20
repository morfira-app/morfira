import { describe, it, expect, beforeAll } from 'vitest';
import '../lib/i18n.js';
import i18n from 'i18next';
import { ApiClientError } from '../lib/api-client.js';
import { apiErrorLine, describeApiError } from '../lib/api-error-text.js';

/**
 * ADR 0591: the server sends its message English and stable plus a key of the language files
 * (`messageKey`, `messageParams`). The client puts the message in the person's language into
 * `err.message` — every place that shows it is thereby translated — and keeps the server's text in
 * `serverMessage`.
 */
describe('Server message in the person’s language', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('de');
  });

  it('a known key becomes the message, with its values', () => {
    const err = new ApiClientError(
      {
        code: 'CONFLICT',
        message: '"Anna" is already taken.',
        messageKey: 'errors.nameTaken.message',
        messageParams: { name: 'Anna' },
      },
      409
    );
    expect(err.message).toBe(i18n.t('errors.nameTaken.message', { name: 'Anna' }));
    expect(err.message).toContain('Anna');
    expect(err.message).not.toBe(err.serverMessage);
    expect(err.serverMessage).toBe('"Anna" is already taken.');
    expect(err.messageKey).toBe('errors.nameTaken.message');
  });

  it('an unknown key or no key keeps the server’s text', () => {
    const unbekannt = new ApiClientError(
      { code: 'NOT_FOUND', message: 'Account not found', messageKey: 'serverErrors.gibtEsNicht.x' },
      404
    );
    expect(unbekannt.message).toBe('Account not found');
    const ohne = new ApiClientError({ code: 'NOT_FOUND', message: 'Account not found' }, 404);
    expect(ohne.message).toBe('Account not found');
    expect(ohne.messageKey).toBeUndefined();
  });

  it('apiErrorLine shows a translated message alone — no coarser catalog headline in front', () => {
    const t = i18n.t.bind(i18n);
    const mitSchluessel = new ApiClientError(
      {
        code: 'CONFLICT',
        message: '"Anna" is already taken.',
        messageKey: 'errors.nameTaken.message',
        messageParams: { name: 'Anna' },
      },
      409
    );
    expect(apiErrorLine(mitSchluessel, t)).toBe(
      i18n.t('errors.nameTaken.message', { name: 'Anna' })
    );
    // Without a key: the catalog text of the code in the person's language, the English text as detail.
    const ohne = new ApiClientError({ code: 'NOT_FOUND', message: 'Workflow not found' }, 404);
    expect(apiErrorLine(ohne, t)).toContain(i18n.t('errors.code.NOT_FOUND.message'));
    expect(apiErrorLine(ohne, t)).toContain('Workflow not found');
  });

  it('describeApiError shows the translated message as the detail', () => {
    const err = new ApiClientError(
      {
        code: 'BAD_REQUEST',
        message: 'The action failed.',
        messageKey: 'errors.generic.message',
      },
      400
    );
    const t = i18n.t.bind(i18n);
    expect(describeApiError(err, t).detail).toBe(i18n.t('errors.generic.message'));
    expect(apiErrorLine(err, t)).toContain(i18n.t('errors.generic.message'));
  });
});

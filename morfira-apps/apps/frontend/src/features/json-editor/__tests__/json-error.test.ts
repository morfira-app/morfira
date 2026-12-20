import { describe, it, expect } from 'vitest';
import { jsonError } from '../JsonEditor.js';

// jsonError is the shared, pure checker behind the json-field element and the record-form field type
// 'json': empty = valid (optional field), valid JSON = null, otherwise the parser message.
describe('jsonError', () => {
  it('treats empty / whitespace as valid (optional field)', () => {
    expect(jsonError('')).toBeNull();
    expect(jsonError('   \n ')).toBeNull();
  });

  it('accepts valid JSON of any shape', () => {
    expect(jsonError('{"a":1,"b":[2,3]}')).toBeNull();
    expect(jsonError('[1,2,3]')).toBeNull();
    expect(jsonError('"text"')).toBeNull();
    expect(jsonError('true')).toBeNull();
  });

  it('reports a message for broken JSON', () => {
    expect(jsonError('{a:1}')).not.toBeNull();
    expect(jsonError('{"a":}')).not.toBeNull();
    expect(jsonError('{"a":1,')).not.toBeNull();
  });
});

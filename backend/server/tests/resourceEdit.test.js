import { describe, expect, it } from 'vitest';
import { parseResourceEdit } from '../src/services/resourceEdit.js';

function message(body) {
  try {
    parseResourceEdit(body);
  } catch (err) {
    expect(err.status).toBe(400);
    expect(err.code).toBe('INVALID_RESOURCE');
    return err.message;
  }
  throw new Error('expected parseResourceEdit to throw');
}

describe('parseResourceEdit', () => {
  it('returns only the fields sent, trimmed, with empty optional fields cleared', () => {
    expect(
      parseResourceEdit({
        contact_phone: ' 604-555-0100 ',
        description: 'Line one\r\nLine two',
        language_support: '   ',
        physical_address: null,
      }),
    ).toEqual({
      contact_phone: '604-555-0100',
      description: 'Line one\nLine two',
      language_support: null,
      physical_address: null,
    });
  });

  it('accepts a valid category and website', () => {
    expect(
      parseResourceEdit({ service_type: 'Legal Aid', official_url: 'https://example.org/help' }),
    ).toEqual({ service_type: 'Legal Aid', official_url: 'https://example.org/help' });
  });

  it.each([
    [undefined, /JSON object/],
    [[], /JSON object/],
    [{}, /Nothing to change/],
    [{ resource_id: 5 }, /can't be edited/],
    [{ created_at: 'x' }, /can't be edited/],
    [{ service_name: '' }, /Name is required/],
    [{ city: null }, /City is required/],
    [{ service_type: 'Pets' }, /Category must be one of/],
    [{ official_url: 'javascript:alert(1)' }, /web address/],
    [{ official_url: 'example.org' }, /web address/],
    [{ official_url: 'https://localhost' }, /web address/],
    [{ contact_phone: 6045550100 }, /must be text/],
    [{ service_name: 'a'.repeat(201) }, /at most 200/],
    [{ service_name: 'Two\nlines' }, /aren't allowed/],
    [{ description: 'bell\u0007' }, /aren't allowed/],
  ])('rejects %j', (body, expected) => {
    expect(message(body)).toMatch(expected);
  });
});

import { HttpError } from '../middleware/errors.js';

// Service types the public site has categories (icons, colours, quick searches) for.
export const SERVICE_TYPES = ['Housing', 'Food', 'Legal Aid', 'Health', 'Senior Support'];

// Fields an administrator can edit, with their limits. `required` fields can't be emptied.
// `multiline` fields may contain line breaks; every other control character is refused.
export const EDITABLE_FIELDS = {
  service_type: { label: 'Category', required: true, max: 50 },
  service_name: { label: 'Name', required: true, max: 200 },
  description: { label: 'Description', max: 2000, multiline: true },
  physical_address: { label: 'Address', max: 300 },
  city: { label: 'City', required: true, max: 100 },
  contact_phone: { label: 'Phone', max: 200 },
  official_url: { label: 'Official website', max: 500 },
  operating_hours: { label: 'Hours', max: 1000, multiline: true },
  eligibility_criteria: { label: 'Eligibility', max: 1000, multiline: true },
  language_support: { label: 'Languages', max: 500 },
};

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const LINE_BREAK = /[\r\n]/;

function invalid(message) {
  return new HttpError(400, 'INVALID_RESOURCE', message);
}

function isWebUrl(value) {
  try {
    const { protocol, hostname } = new URL(value);
    return (protocol === 'https:' || protocol === 'http:') && hostname.includes('.');
  } catch {
    return false;
  }
}

/**
 * Checks an edit from the admin page. Only the fields sent are changed; a field sent as
 * an empty string (or null) is cleared, unless it is required.
 * @param {unknown} body
 * @returns {Record<string, string|null>} Normalized values, keyed by column name.
 */
export function parseResourceEdit(body) {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw invalid('Send the fields to change as a JSON object.');
  }
  const entries = Object.entries(body);
  if (!entries.length) throw invalid('Nothing to change.');

  const edit = {};
  for (const [field, raw] of entries) {
    const rule = EDITABLE_FIELDS[field];
    if (!rule) throw invalid(`${field} can't be edited.`);
    if (raw !== null && typeof raw !== 'string') throw invalid(`${rule.label} must be text.`);

    const value = (raw ?? '').replace(/\r\n?/g, '\n').trim();
    if (!value) {
      if (rule.required) throw invalid(`${rule.label} is required.`);
      edit[field] = null;
      continue;
    }
    if (value.length > rule.max) throw invalid(`${rule.label} must be at most ${rule.max} characters.`);
    if (CONTROL.test(value) || (!rule.multiline && LINE_BREAK.test(value))) {
      throw invalid(`${rule.label} contains characters that aren't allowed.`);
    }
    if (field === 'service_type' && !SERVICE_TYPES.includes(value)) {
      throw invalid(`Category must be one of: ${SERVICE_TYPES.join(', ')}.`);
    }
    if (field === 'official_url' && !isWebUrl(value)) {
      throw invalid('Official website must be a full web address starting with https://');
    }
    edit[field] = value;
  }
  return edit;
}

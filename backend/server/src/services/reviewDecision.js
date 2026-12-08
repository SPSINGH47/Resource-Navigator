import { HttpError } from '../middleware/errors.js';
import { CHECKLIST_IDS } from './reviewChecklist.js';

// Decisions a reviewer can record. "Pending" is the state of a new or re-opened listing,
// not a decision, so it is not accepted here.
export const DECISIONS = ['Verified', 'Flagged', 'Rejected'];

const MAX_EVIDENCE_LENGTH = 2000;
const MAX_REASON_LENGTH = 1000;

function invalid(message) {
  return new HttpError(400, 'INVALID_DECISION', message);
}

/** Trimmed text, or null when empty. Throws when not a string or too long. */
function optionalText(value, field, maxLength) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw invalid(`${field} must be text.`);
  const text = value.trim();
  if (text.length > maxLength) throw invalid(`${field} must be at most ${maxLength} characters.`);
  return text || null;
}

/**
 * Checks a review decision from the admin page and returns it in the form the database
 * stores. Every checklist item is stored (unchecked items as false), so the record shows
 * exactly what the reviewer confirmed.
 * @param {unknown} body POST body: {verification_status, checklist, verification_evidence, rejection_reason}
 * @returns {{status: string, checklist: Record<string, boolean>, evidence: string|null, rejectionReason: string|null}}
 */
export function parseDecision(body) {
  const { verification_status: status, checklist = {} } = body ?? {};

  if (!DECISIONS.includes(status)) {
    throw invalid(`verification_status must be one of: ${DECISIONS.join(', ')}.`);
  }
  if (typeof checklist !== 'object' || checklist === null || Array.isArray(checklist)) {
    throw invalid('checklist must be an object of true/false answers.');
  }
  for (const [key, value] of Object.entries(checklist)) {
    if (!CHECKLIST_IDS.includes(key)) throw invalid(`Unknown checklist item: ${key}.`);
    if (typeof value !== 'boolean') throw invalid(`Checklist item ${key} must be true or false.`);
  }
  const answers = Object.fromEntries(CHECKLIST_IDS.map((id) => [id, checklist[id] === true]));
  const evidence = optionalText(body.verification_evidence, 'verification_evidence', MAX_EVIDENCE_LENGTH);
  const reason = optionalText(body.rejection_reason, 'rejection_reason', MAX_REASON_LENGTH);

  if (status === 'Verified') {
    if (!CHECKLIST_IDS.every((id) => answers[id])) {
      throw invalid('Every checklist item must be confirmed before a listing can be verified.');
    }
    if (!evidence) throw invalid('Record the evidence you checked before verifying this listing.');
  }
  if (status === 'Flagged' && !evidence) {
    throw invalid('Add a note explaining what needs to be checked.');
  }
  if (status === 'Rejected' && !reason) {
    throw invalid('Give a reason for rejecting this listing.');
  }

  return {
    status,
    checklist: answers,
    evidence,
    // A reason only belongs to a rejection.
    rejectionReason: status === 'Rejected' ? reason : null,
  };
}

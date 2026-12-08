import { describe, expect, it } from 'vitest';
import { parseDecision } from '../src/services/reviewDecision.js';
import { CHECKLIST_IDS } from '../src/services/reviewChecklist.js';

const ALL_CHECKED = Object.fromEntries(CHECKLIST_IDS.map((id) => [id, true]));
const NONE_CHECKED = Object.fromEntries(CHECKLIST_IDS.map((id) => [id, false]));

function message(body) {
  try {
    parseDecision(body);
  } catch (err) {
    expect(err.status).toBe(400);
    expect(err.code).toBe('INVALID_DECISION');
    return err.message;
  }
  throw new Error('expected parseDecision to throw');
}

describe('parseDecision', () => {
  it('accepts a verification with every item checked and evidence', () => {
    expect(
      parseDecision({
        verification_status: 'Verified',
        checklist: ALL_CHECKED,
        verification_evidence: '  211 BC listing, Dec 2026  ',
        rejection_reason: 'ignored',
      }),
    ).toEqual({
      status: 'Verified',
      checklist: ALL_CHECKED,
      evidence: '211 BC listing, Dec 2026',
      rejectionReason: null,
    });
  });

  it('refuses to verify with an item unchecked or missing', () => {
    const { phone: _phone, ...missingPhone } = ALL_CHECKED;
    for (const checklist of [{ ...ALL_CHECKED, phone: false }, missingPhone, {}]) {
      expect(message({ verification_status: 'Verified', checklist, verification_evidence: 'x' })).toMatch(
        /Every checklist item/,
      );
    }
  });

  it('refuses to verify without evidence', () => {
    for (const verification_evidence of [undefined, null, '', '   ']) {
      expect(
        message({ verification_status: 'Verified', checklist: ALL_CHECKED, verification_evidence }),
      ).toMatch(/evidence/);
    }
  });

  it('requires a reason to reject, and stores the unchecked items as false', () => {
    expect(message({ verification_status: 'Rejected' })).toMatch(/reason/);
    expect(parseDecision({ verification_status: 'Rejected', rejection_reason: 'Closed in 2025' })).toEqual({
      status: 'Rejected',
      checklist: NONE_CHECKED,
      evidence: null,
      rejectionReason: 'Closed in 2025',
    });
  });

  it('requires a note to flag', () => {
    expect(message({ verification_status: 'Flagged', checklist: { phone: true } })).toMatch(/note/);
    expect(
      parseDecision({ verification_status: 'Flagged', verification_evidence: 'Phone disconnected' }),
    ).toMatchObject({ status: 'Flagged', evidence: 'Phone disconnected', rejectionReason: null });
  });

  it.each([
    [{}, /verification_status/],
    [{ verification_status: 'Pending' }, /verification_status/],
    [{ verification_status: 'verified' }, /verification_status/],
    [{ verification_status: 'Rejected', rejection_reason: 'x', checklist: [] }, /checklist/],
    [{ verification_status: 'Rejected', rejection_reason: 'x', checklist: null }, /checklist/],
    [{ verification_status: 'Rejected', rejection_reason: 'x', checklist: { hacked: true } }, /Unknown/],
    [
      { verification_status: 'Rejected', rejection_reason: 'x', checklist: { phone: 'yes' } },
      /true or false/,
    ],
    [{ verification_status: 'Rejected', rejection_reason: 42 }, /text/],
    [{ verification_status: 'Rejected', rejection_reason: 'x'.repeat(1001) }, /at most 1000/],
    [{ verification_status: 'Flagged', verification_evidence: 'x'.repeat(2001) }, /at most 2000/],
  ])('rejects %j', (body, expected) => {
    expect(message(body)).toMatch(expected);
  });

  it('rejects a missing body', () => {
    expect(message(undefined)).toMatch(/verification_status/);
  });
});

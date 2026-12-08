// The verification checklist (FR10). A resource can only be marked Verified when every
// item is checked. To change the items, edit this list: the admin page reads it from
// GET /api/admin/resources/:id, so the labels shown and the rules enforced stay in step.
export const CHECKLIST_ITEMS = [
  { id: 'org_active', label: 'The organization exists and is currently operating' },
  { id: 'address', label: 'Address confirmed (or the service has no public address)' },
  { id: 'phone', label: 'Phone number confirmed' },
  { id: 'hours', label: 'Operating hours confirmed' },
  { id: 'eligibility', label: 'Eligibility criteria confirmed' },
  { id: 'official_url', label: 'Official website link works and belongs to the organization' },
  { id: 'evidence_source', label: 'Source of the evidence recorded below' },
];

export const CHECKLIST_IDS = CHECKLIST_ITEMS.map((item) => item.id);

-- FR10: the reviewer's answers to the verification checklist, stored with each decision.
-- Keys are the item ids in src/services/reviewChecklist.js, values are true/false,
-- e.g. {"org_active": true, "address": true, ...}. NULL for reviews recorded before this
-- column existed (the seed data) or written outside the admin interface.
ALTER TABLE resource_reviews ADD COLUMN checklist jsonb;

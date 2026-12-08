// Runs against a real PostgreSQL database. Set TEST_DATABASE_URL to an empty
// database you don't mind being reset, e.g. a local resource_navigator_test.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { migrate } from '../src/db/migrate.js';
import { seed } from '../src/db/seed.js';
import { createResourceRepository } from '../src/db/resourceRepository.js';
import { createAdminRepository } from '../src/db/adminRepository.js';
import { createReviewRepository } from '../src/db/reviewRepository.js';
import { parseDecision } from '../src/services/reviewDecision.js';
import { parseResourceEdit } from '../src/services/resourceEdit.js';
import { CHECKLIST_IDS } from '../src/services/reviewChecklist.js';
import { createAuthService, hashPassword } from '../src/services/authService.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('database integration', () => {
  let pool;
  let repo;

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    await pool.query(
      'DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT ALL ON SCHEMA public TO public',
    );
    await migrate(pool);
    await seed(pool);
    repo = createResourceRepository(pool);
  });

  afterAll(async () => {
    await pool?.end();
  });

  it('seeds every record with one review', async () => {
    const { rows } = await pool.query(
      'SELECT (SELECT count(*) FROM verified_resources)::int AS r, (SELECT count(*) FROM resource_reviews)::int AS v',
    );
    expect(rows[0].r).toBeGreaterThan(0);
    expect(rows[0].v).toBe(rows[0].r);
  });

  it('treats categories as a strict filter, with keywords only ranking', async () => {
    const rows = await repo.search({
      categories: ['Health'],
      keywords: ['accident', 'emergency', 'housing', 'legal'],
      city: 'Vancouver',
      limit: 20,
    });
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect([r.service_type, r.city]).toEqual(['Health', 'Vancouver']);
  });

  it('loads public resources by ID in the order given', async () => {
    const all = await repo.list({ city: null, serviceType: null });
    const [a, b] = [all.at(0).resource_id, all.at(1).resource_id];
    const rows = await repo.findByIds([b, a, 999999]);
    expect(rows.map((r) => r.resource_id)).toEqual([b, a]);
  });

  it('finds food banks in Surrey by category and city', async () => {
    const rows = await repo.search({
      categories: ['Food'],
      keywords: ['food', 'bank'],
      city: 'surrey',
      limit: 20,
    });
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect(r.city).toBe('Surrey');
    expect(rows[0].service_type).toBe('Food');
  });

  it('matches on full-text keywords without a category', async () => {
    const rows = await repo.search({ categories: [], keywords: ['tenancy'], city: null, limit: 20 });
    expect(rows.map((r) => r.service_type)).toContain('Legal Aid');
  });

  it('fallback text search matches any word of a plain-language query', async () => {
    // PostgreSQL drops the stop words and stems the rest; any remaining word can match.
    const rows = await repo.searchText({
      query: "I can't pay rent and I'm running low on food",
      city: null,
      limit: 20,
    });
    const types = new Set(rows.map((r) => r.service_type));
    expect(types.has('Food')).toBe(true);
    const surrey = await repo.searchText({ query: 'food bank', city: 'surrey', limit: 20 });
    expect(surrey.length).toBeGreaterThan(0);
    for (const r of surrey) expect(r.city).toBe('Surrey');
  });

  it('fallback text search returns nothing for stop words or punctuation only', async () => {
    expect(await repo.searchText({ query: 'the and of', city: null, limit: 20 })).toEqual([]);
    expect(await repo.searchText({ query: "'); -- !!", city: null, limit: 20 })).toEqual([]);
  });

  it('excludes a resource once its latest review is not Verified (FR9)', async () => {
    const [first] = await repo.search({ categories: ['Housing'], keywords: [], city: null, limit: 1 });
    await pool.query(
      "INSERT INTO resource_reviews (resource_id, reviewed_at, verification_status) VALUES ($1, now(), 'Flagged')",
      [first.resource_id],
    );
    expect(await repo.findById(first.resource_id)).toBeNull();
    const rows = await repo.search({ categories: ['Housing'], keywords: [], city: null, limit: 50 });
    expect(rows.map((r) => r.resource_id)).not.toContain(first.resource_id);
  });

  it('lists resources filtered by city and type', async () => {
    const rows = await repo.list({ city: 'SURREY', serviceType: 'food' });
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect([r.city, r.service_type]).toEqual(['Surrey', 'Food']);
    expect(await repo.listServiceTypes()).toContain('Legal Aid');
  });

  it('creates an admin and signs in against the real table', async () => {
    const admins = createAdminRepository(pool);
    const created = await admins.create({
      username: 'Reviewer1',
      passwordHash: await hashPassword('a long test password'),
      role: 'moderator',
    });
    expect(created).toEqual({ user_id: expect.any(Number), username: 'Reviewer1', role: 'moderator' });
    expect(await admins.findById(created.user_id)).not.toHaveProperty('password_hash');

    const auth = createAuthService({ adminRepository: admins, jwtSecret: 'x'.repeat(32) });
    const session = await auth.login('reviewer1', 'a long test password');
    expect(session.user.username).toBe('Reviewer1');
    expect(await auth.verify(session.token)).toEqual(created);
    expect(await auth.login('reviewer1', 'wrong password')).toBeNull();
  });

  it('counts and lists resources by their latest review only', async () => {
    const reviews = createReviewRepository(pool);
    const before = await reviews.stats();
    const { rows: picked } = await pool.query(
      'SELECT resource_id FROM public_resources ORDER BY resource_id LIMIT 4',
    );
    const [pending, flagged, rejected, stillVerified] = picked.map((r) => r.resource_id);
    const { rows: admin } = await pool.query(
      `INSERT INTO admin_users (username, password_hash, role)
       VALUES ('queue-reviewer', 'x', 'moderator') RETURNING user_id`,
    );
    await pool.query(
      `INSERT INTO resource_reviews (resource_id, reviewed_by, reviewed_at, verification_status, rejection_reason)
       VALUES ($1, NULL, now(), 'Pending', NULL),
              ($2, $5, now(), 'Flagged', NULL),
              ($3, $5, now(), 'Rejected', 'Closed permanently'),
              ($4, NULL, '2000-01-01', 'Pending', NULL)`,
      [pending, flagged, rejected, stillVerified, admin[0].user_id],
    );

    // An older Pending review does not override a newer Verified one.
    const after = await reviews.stats();
    expect(after.Pending).toBe(before.Pending + 1);
    expect(after.Flagged).toBe(before.Flagged + 1);
    expect(after.Rejected).toBe(before.Rejected + 1);
    expect(after.Verified).toBe(before.Verified - 3);

    const queue = await reviews.listByStatus({ statuses: ['Pending', 'Flagged'], limit: 200 });
    const queued = queue.map((r) => r.resource_id);
    expect(queued).toHaveLength(after.Pending + after.Flagged);
    expect(queued).toEqual(expect.arrayContaining([pending, flagged]));
    expect(queued).not.toContain(rejected);
    expect(queued).not.toContain(stillVerified);
    expect(queue.find((r) => r.resource_id === flagged).reviewed_by).toBe('queue-reviewer');
    expect(queue[0]).not.toHaveProperty('password_hash');

    const rejectedRows = await reviews.listByStatus({ statuses: ['Rejected'], limit: 200 });
    expect(rejectedRows).toHaveLength(after.Rejected);
    expect(rejectedRows.find((r) => r.resource_id === rejected).rejection_reason).toBe('Closed permanently');

    const due = await reviews.listDue({ limit: 200 });
    expect(due).toHaveLength(after.due_for_review);
    const today = new Date().toISOString().slice(0, 10);
    for (const r of due) {
      expect(r.verification_status).toBe('Verified');
      expect(r.next_review_due.toISOString().slice(0, 10) <= today).toBe(true);
    }
    const dates = due.map((r) => r.next_review_due.getTime());
    expect(dates).toEqual([...dates].sort((a, b) => a - b));
  });

  it('records decisions as new reviews and applies them to the public view', async () => {
    const reviews = createReviewRepository(pool);
    const { rows: picked } = await pool.query(
      'SELECT resource_id FROM public_resources ORDER BY resource_id DESC LIMIT 1',
    );
    const id = picked[0].resource_id;
    const { rows: admin } = await pool.query(
      `INSERT INTO admin_users (username, password_hash, role)
       VALUES ('decider', 'x', 'administrator') RETURNING user_id`,
    );
    const reviewerId = admin[0].user_id;
    const before = await reviews.findWithHistory(id);

    // Reject: hidden from the public, reason and reviewer stored.
    const rejected = await reviews.recordDecision({
      resourceId: id,
      reviewerId,
      ...parseDecision({ verification_status: 'Rejected', rejection_reason: 'Closed permanently' }),
    });
    expect(rejected).toMatchObject({
      resource_id: id,
      verification_status: 'Rejected',
      rejection_reason: 'Closed permanently',
      reviewed_by: 'decider',
      next_review_due: null,
    });
    expect(rejected.checklist).toEqual(Object.fromEntries(CHECKLIST_IDS.map((k) => [k, false])));
    expect(await repo.findById(id)).toBeNull();

    // Verify again: public again, due one month from today.
    const verified = await reviews.recordDecision({
      resourceId: id,
      reviewerId,
      ...parseDecision({
        verification_status: 'Verified',
        checklist: Object.fromEntries(CHECKLIST_IDS.map((k) => [k, true])),
        verification_evidence: 'Called the office, Dec 2026',
      }),
    });
    const { rows: due } = await pool.query("SELECT (current_date + interval '1 month')::date AS d");
    expect(verified.next_review_due).toEqual(due[0].d);
    expect(await repo.findById(id)).not.toBeNull();

    // History is kept, newest first; earlier rows are unchanged.
    const after = await reviews.findWithHistory(id);
    expect(after.history.map((r) => r.verification_status).slice(0, 2)).toEqual(['Verified', 'Rejected']);
    expect(after.history.slice(2)).toEqual(before.history);
    expect(after.resource.resource_id).toBe(id);

    expect(await reviews.findWithHistory(2_000_000_000)).toBeNull();
    expect(
      await reviews.recordDecision({
        resourceId: 2_000_000_000,
        reviewerId,
        ...parseDecision({ verification_status: 'Rejected', rejection_reason: 'x' }),
      }),
    ).toBeNull();
  });

  it('edits details and sends the listing back to Pending, only when something changed', async () => {
    const reviews = createReviewRepository(pool);
    const { rows: picked } = await pool.query(
      'SELECT resource_id, contact_phone, city FROM public_resources ORDER BY resource_id LIMIT 1 OFFSET 10',
    );
    const { resource_id: id, contact_phone: phone, city } = picked[0];
    const { rows: admin } = await pool.query(
      `INSERT INTO admin_users (username, password_hash, role)
       VALUES ('editor', 'x', 'administrator') RETURNING user_id`,
    );
    const editorId = admin[0].user_id;

    // Sending the current values changes nothing and adds no review.
    const same = await reviews.updateDetails({
      resourceId: id,
      editorId,
      fields: parseResourceEdit({ contact_phone: phone, city }),
    });
    expect(same.changed).toEqual([]);
    expect(same.review).toBeNull();
    expect(await repo.findById(id)).not.toBeNull();

    const edited = await reviews.updateDetails({
      resourceId: id,
      editorId,
      fields: parseResourceEdit({ contact_phone: '604-555-0199', city, language_support: '' }),
    });
    expect(edited.changed).toEqual(['contact_phone', 'language_support']);
    expect(edited.resource).toMatchObject({ contact_phone: '604-555-0199', language_support: null });
    expect(edited.review).toMatchObject({
      resource_id: id,
      verification_status: 'Pending',
      reviewed_by: 'editor',
    });
    expect(edited.review.verification_evidence).toMatch(/contact_phone, language_support/);

    // Hidden from the public, and first in line in the review queue's history.
    expect(await repo.findById(id)).toBeNull();
    const { history } = await reviews.findWithHistory(id);
    expect(history[0].review_id).toBe(edited.review.review_id);

    expect(
      await reviews.updateDetails({ resourceId: 2_000_000_000, editorId, fields: { city: 'Surrey' } }),
    ).toBeNull();
  });

  it('migrations are idempotent', async () => {
    expect(await migrate(pool)).toEqual([]);
  });
});

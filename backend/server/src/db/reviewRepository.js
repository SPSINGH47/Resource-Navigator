// Data access for the admin review workflow. All SQL is parameterized.
//
// A resource's status is always its LATEST review (newest reviewed_at, then newest
// review_id), the same rule the public_resources view uses. Old reviews are history
// and are never edited.

const LATEST_REVIEWS = `
  SELECT DISTINCT ON (resource_id) *
    FROM resource_reviews
   ORDER BY resource_id, reviewed_at DESC NULLS LAST, review_id DESC`;

const QUEUE_COLUMNS = `
  r.resource_id, r.service_type, r.service_name, r.city, r.official_url,
  lr.review_id, lr.verification_status, lr.reviewed_at, lr.next_review_due,
  lr.verification_evidence, lr.rejection_reason,
  u.username AS reviewed_by`;

export const REVIEW_STATUSES = ['Pending', 'Verified', 'Rejected', 'Flagged'];

const RESOURCE_COLUMNS = `
  resource_id, service_type, service_name, description, physical_address, city,
  contact_phone, official_url, operating_hours, eligibility_criteria, language_support,
  created_at`;

// Columns updateDetails may write. Column names are never taken from user input.
const EDITABLE_COLUMNS = [
  'service_type',
  'service_name',
  'description',
  'physical_address',
  'city',
  'contact_phone',
  'official_url',
  'operating_hours',
  'eligibility_criteria',
  'language_support',
];

const REVIEW_COLUMNS = `
  rr.review_id, rr.resource_id, rr.verification_status, rr.reviewed_at, rr.next_review_due,
  rr.verification_evidence, rr.rejection_reason, rr.checklist,
  u.username AS reviewed_by`;

/**
 * @param {import('pg').Pool} pool
 */
export function createReviewRepository(pool) {
  return {
    /**
     * Number of resources in each latest-review status, plus how many Verified
     * resources are due (or overdue) for their monthly review.
     * @returns {Promise<{Pending: number, Verified: number, Rejected: number, Flagged: number, due_for_review: number}>}
     */
    async stats() {
      const { rows } = await pool.query(
        `SELECT lr.verification_status AS status,
                count(*)::int AS total,
                count(*) FILTER (
                  WHERE lr.verification_status = 'Verified' AND lr.next_review_due <= current_date
                )::int AS due
           FROM (${LATEST_REVIEWS}) lr
          GROUP BY lr.verification_status`,
      );
      const stats = Object.fromEntries(REVIEW_STATUSES.map((s) => [s, 0]));
      let due = 0;
      for (const row of rows) {
        stats[row.status] = row.total;
        due += row.due;
      }
      return { ...stats, due_for_review: due };
    },

    /**
     * Resources whose latest review has one of the given statuses, longest-waiting first.
     * @param {{statuses: string[], limit: number}} params
     */
    async listByStatus({ statuses, limit }) {
      const { rows } = await pool.query(
        `SELECT ${QUEUE_COLUMNS}
           FROM (${LATEST_REVIEWS}) lr
           JOIN verified_resources r ON r.resource_id = lr.resource_id
           LEFT JOIN admin_users u ON u.user_id = lr.reviewed_by
          WHERE lr.verification_status = ANY($1::verification_status[])
          ORDER BY lr.reviewed_at ASC NULLS FIRST, r.resource_id
          LIMIT $2`,
        [statuses, limit],
      );
      return rows;
    },

    /**
     * Verified resources whose latest next_review_due is today or earlier (FR11), oldest first.
     * @param {{limit: number}} params
     */
    async listDue({ limit }) {
      const { rows } = await pool.query(
        `SELECT ${QUEUE_COLUMNS}
           FROM (${LATEST_REVIEWS}) lr
           JOIN verified_resources r ON r.resource_id = lr.resource_id
           LEFT JOIN admin_users u ON u.user_id = lr.reviewed_by
          WHERE lr.verification_status = 'Verified' AND lr.next_review_due <= current_date
          ORDER BY lr.next_review_due ASC, r.resource_id
          LIMIT $1`,
        [limit],
      );
      return rows;
    },

    /**
     * One resource (any status) with its full review history, newest first.
     * history[0] is the latest review, which decides the resource's status.
     * @param {number} resourceId
     * @returns {Promise<{resource: object, history: object[]}|null>}
     */
    async findWithHistory(resourceId) {
      const { rows } = await pool.query(
        `SELECT ${RESOURCE_COLUMNS} FROM verified_resources WHERE resource_id = $1`,
        [resourceId],
      );
      if (!rows[0]) return null;
      const { rows: history } = await pool.query(
        `SELECT ${REVIEW_COLUMNS}
           FROM resource_reviews rr
           LEFT JOIN admin_users u ON u.user_id = rr.reviewed_by
          WHERE rr.resource_id = $1
          ORDER BY rr.reviewed_at DESC NULLS LAST, rr.review_id DESC`,
        [resourceId],
      );
      return { resource: rows[0], history };
    },

    /**
     * Records a decision as a NEW review row (old rows are never changed: they are the
     * audit trail). Verified decisions are due for review again in one month (FR11).
     * @param {{resourceId: number, reviewerId: number, status: string, checklist: object,
     *   evidence: string|null, rejectionReason: string|null}} decision
     * @returns {Promise<object|null>} The new review, or null if the resource doesn't exist.
     */
    async recordDecision({ resourceId, reviewerId, status, checklist, evidence, rejectionReason }) {
      const { rows } = await pool.query(
        `WITH inserted AS (
           INSERT INTO resource_reviews
             (resource_id, reviewed_by, reviewed_at, verification_status,
              verification_evidence, rejection_reason, checklist, next_review_due)
           SELECT r.resource_id, $2, now(), $3::verification_status, $4, $5, $6::jsonb,
                  CASE WHEN $3 = 'Verified' THEN (current_date + interval '1 month')::date END
             FROM verified_resources r
            WHERE r.resource_id = $1
           RETURNING *
         )
         SELECT ${REVIEW_COLUMNS}
           FROM inserted rr
           LEFT JOIN admin_users u ON u.user_id = rr.reviewed_by`,
        [resourceId, reviewerId, status, evidence, rejectionReason, JSON.stringify(checklist)],
      );
      return rows[0] ?? null;
    },

    /**
     * Changes a resource's details and, if anything actually changed, puts it back to
     * Pending (a new review row by the editor) so it is re-checked before it is public
     * again. Both happen in one transaction.
     * @param {{resourceId: number, editorId: number, fields: Record<string, string|null>}} edit
     * @returns {Promise<{resource: object, changed: string[], review: object|null}|null>}
     *   null if the resource doesn't exist; review is null when nothing changed.
     */
    async updateDetails({ resourceId, editorId, fields }) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const { rows } = await client.query(
          `SELECT ${RESOURCE_COLUMNS} FROM verified_resources WHERE resource_id = $1 FOR UPDATE`,
          [resourceId],
        );
        const current = rows[0];
        if (!current) {
          await client.query('ROLLBACK');
          return null;
        }

        const changed = EDITABLE_COLUMNS.filter(
          (column) => column in fields && fields[column] !== current[column],
        );
        if (!changed.length) {
          await client.query('ROLLBACK');
          return { resource: current, changed, review: null };
        }

        const { rows: updated } = await client.query(
          `UPDATE verified_resources
              SET ${changed.map((column, i) => `${column} = $${i + 2}`).join(', ')}
            WHERE resource_id = $1
        RETURNING ${RESOURCE_COLUMNS}`,
          [resourceId, ...changed.map((column) => fields[column])],
        );
        const { rows: review } = await client.query(
          `WITH inserted AS (
             INSERT INTO resource_reviews
               (resource_id, reviewed_by, reviewed_at, verification_status, verification_evidence)
             VALUES ($1, $2, now(), 'Pending', $3)
             RETURNING *
           )
           SELECT ${REVIEW_COLUMNS}
             FROM inserted rr
             LEFT JOIN admin_users u ON u.user_id = rr.reviewed_by`,
          [resourceId, editorId, `Details edited (${changed.join(', ')}). Needs re-verification.`],
        );
        await client.query('COMMIT');
        return { resource: updated[0], changed, review: review[0] };
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
  };
}

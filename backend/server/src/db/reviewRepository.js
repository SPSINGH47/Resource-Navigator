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
  };
}

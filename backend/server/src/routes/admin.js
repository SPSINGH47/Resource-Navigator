import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { clientKey } from '../middleware/proxyGate.js';
import { HttpError } from '../middleware/errors.js';
import { requireAdmin, SESSION_COOKIE } from '../middleware/requireAdmin.js';
import { SESSION_TTL_SECONDS } from '../services/authService.js';
import { REVIEW_STATUSES } from '../db/reviewRepository.js';
import { CHECKLIST_ITEMS } from '../services/reviewChecklist.js';
import { parseDecision } from '../services/reviewDecision.js';
import { parseResourceEdit, SERVICE_TYPES } from '../services/resourceEdit.js';

const MAX_USERNAME_LENGTH = 64;
const MAX_PASSWORD_LENGTH = 200;
// Upper bound on rows in one review list; the dataset is ~100 resources.
const REVIEW_LIST_LIMIT = 200;
const DEFAULT_QUEUE_STATUSES = ['Pending', 'Flagged'];

// PostgreSQL integer columns hold up to 2^31 - 1.
const MAX_ID = 2_147_483_647;

/** "/resources/42" → 42; throws 400 for anything that isn't a valid id. */
function parseId(value) {
  const id = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || id < 1 || id > MAX_ID) {
    throw new HttpError(400, 'INVALID_ID', 'Resource id must be a positive whole number.');
  }
  return id;
}

/** "Pending,Flagged" → ['Pending', 'Flagged']; throws 400 on anything else. */
function parseStatuses(value) {
  if (value === undefined || value === '') return DEFAULT_QUEUE_STATUSES;
  const statuses = typeof value === 'string' ? [...new Set(value.split(','))] : [];
  if (!statuses.length || !statuses.every((s) => REVIEW_STATUSES.includes(s))) {
    throw new HttpError(
      400,
      'INVALID_STATUS',
      `status must be a comma-separated list of: ${REVIEW_STATUSES.join(', ')}.`,
    );
  }
  return statuses;
}

/**
 * Admin routes under /api/admin: authentication, and (when a reviewRepository is given)
 * the review dashboard. The session token is only ever sent in an httpOnly cookie,
 * never in a response body.
 * @param {{authService: object, secureCookies: boolean, reviewRepository?: object}} deps
 */
export function adminRouter({ authService, secureCookies, reviewRepository }) {
  const router = Router();

  // Account data must never be cached by the browser or a proxy.
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  const cookieOptions = {
    httpOnly: true,
    secure: secureCookies,
    sameSite: 'strict',
    path: '/api/admin',
  };

  //rate limiter
  const loginLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: 10,
    keyGenerator: clientKey,
    validate: { xForwardedForHeader: false },
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many sign-in attempts. Please wait 15 minutes and try again.',
      },
    },
  });

  router.post('/login', loginLimiter, async (req, res) => {
    const { username, password } = req.body ?? {};
    if (
      typeof username !== 'string' ||
      typeof password !== 'string' ||
      !username.trim() ||
      !password ||
      username.length > MAX_USERNAME_LENGTH ||
      password.length > MAX_PASSWORD_LENGTH
    ) {
      throw new HttpError(400, 'INVALID_CREDENTIALS_FORMAT', 'Please enter your username and password.');
    }

    const result = await authService.login(username.trim(), password);
    if (!result) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid username or password.');
    }

    res.cookie(SESSION_COOKIE, result.token, { ...cookieOptions, maxAge: SESSION_TTL_SECONDS * 1000 });
    res.json({ user: result.user });
  });

  router.post('/logout', (_req, res) => {
    res.clearCookie(SESSION_COOKIE, cookieOptions);
    res.json({ status: 'ok' });
  });

  // The signed-in account. The dashboard calls this to check the session.
  router.get('/me', requireAdmin({ authService }), (req, res) => {
    res.json({ user: req.admin });
  });

  if (reviewRepository) {
    const signedIn = requireAdmin({ authService });

    // Dashboard counts by latest review status.
    router.get('/stats', signedIn, async (_req, res) => {
      res.json({ stats: await reviewRepository.stats() });
    });

    // Review queue. Registered before any /reviews/:id route so "due" is never read as an id.
    router.get('/reviews/due', signedIn, async (_req, res) => {
      const reviews = await reviewRepository.listDue({ limit: REVIEW_LIST_LIMIT });
      res.json({ count: reviews.length, reviews });
    });

    router.get('/reviews', signedIn, async (req, res) => {
      const statuses = parseStatuses(req.query.status);
      const reviews = await reviewRepository.listByStatus({ statuses, limit: REVIEW_LIST_LIMIT });
      res.json({ statuses, count: reviews.length, reviews });
    });

    // One resource in any status, with its review history and the checklist to review it against.
    router.get('/resources/:id', signedIn, async (req, res) => {
      const found = await reviewRepository.findWithHistory(parseId(req.params.id));
      if (!found) throw new HttpError(404, 'NOT_FOUND', 'This resource was not found.');
      res.json({ ...found, checklist_items: CHECKLIST_ITEMS, service_types: SERVICE_TYPES });
    });

    // FR10: record a decision. Always inserts a new review; history is never edited.
    router.post('/resources/:id/reviews', signedIn, async (req, res) => {
      const resourceId = parseId(req.params.id);
      const decision = parseDecision(req.body);
      const review = await reviewRepository.recordDecision({
        resourceId,
        reviewerId: req.admin.user_id,
        ...decision,
      });
      if (!review) throw new HttpError(404, 'NOT_FOUND', 'This resource was not found.');
      res.status(201).json({ review });
    });

    // Task E: administrators fix a listing's details. Any real change puts it back to
    // Pending, hidden from the public until a reviewer verifies it again.
    router.patch(
      '/resources/:id',
      requireAdmin({ authService, roles: ['administrator'] }),
      async (req, res) => {
        const resourceId = parseId(req.params.id);
        const fields = parseResourceEdit(req.body);
        const result = await reviewRepository.updateDetails({
          resourceId,
          editorId: req.admin.user_id,
          fields,
        });
        if (!result) throw new HttpError(404, 'NOT_FOUND', 'This resource was not found.');
        res.json(result);
      },
    );
  }

  return router;
}

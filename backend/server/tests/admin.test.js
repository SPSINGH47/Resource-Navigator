import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { createAuthService } from '../src/services/authService.js';

const SECRET = 'test-secret-that-is-at-least-32-characters-long';
const PASSWORD = 'correct horse battery';
let hash;
beforeAll(async () => {
  hash = await bcrypt.hash(PASSWORD, 4);
});

function makeApp(users) {
  const adminRepository = {
    findByUsername: vi.fn(
      async (u) => users.find((x) => x.username.toLowerCase() === u.toLowerCase()) ?? null,
    ),
    findById: vi.fn(async (id) => {
      const u = users.find((x) => x.user_id === id);
      return u ? { user_id: u.user_id, username: u.username, role: u.role } : null;
    }),
  };
  const authService = createAuthService({ adminRepository, jwtSecret: SECRET });
  return { app: createApp({ repository: {}, authService, logRequests: false }), adminRepository };
}

let users;
let app;
beforeEach(() => {
  users = [
    { user_id: 1, username: 'alice', password_hash: hash, role: 'administrator' },
    { user_id: 2, username: 'mo', password_hash: hash, role: 'moderator' },
  ];
  ({ app } = makeApp(users));
});

function sessionCookie(res) {
  return res.headers['set-cookie']?.find((c) => c.startsWith('admin_session='));
}

describe('POST /api/admin/login', () => {
  it('sets an httpOnly, SameSite=Strict session cookie and never returns the token', async () => {
    const res = await request(app).post('/api/admin/login').send({ username: 'alice', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ user: { user_id: 1, username: 'alice', role: 'administrator' } });
    const cookie = sessionCookie(res);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).toMatch(/Path=\/api\/admin/);
    expect(JSON.stringify(res.body)).not.toMatch(/eyJ/); // no JWT in the body
    expect(JSON.stringify(res.body)).not.toContain('password_hash');
  });

  it('lets moderators sign in too', async () => {
    const res = await request(app).post('/api/admin/login').send({ username: 'MO', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('moderator');
  });

  it.each([
    ['wrong password', { username: 'alice', password: 'nope' }],
    ['unknown user', { username: 'ghost', password: PASSWORD }],
  ])('returns the same 401 for a %s', async (_label, body) => {
    const res = await request(app).post('/api/admin/login').send(body);
    expect(res.status).toBe(401);
    expect(res.body.error).toEqual({ code: 'INVALID_CREDENTIALS', message: 'Invalid username or password.' });
    expect(sessionCookie(res)).toBeUndefined();
  });

  it.each([
    {},
    { username: 'alice' },
    { username: '  ', password: 'x' },
    { username: ['alice'], password: 'x' },
  ])('rejects malformed body %j', async (body) => {
    const res = await request(app).post('/api/admin/login').send(body);
    expect(res.status).toBe(400);
  });

  it('rate-limits repeated failed attempts', async () => {
    for (let i = 0; i < 10; i++) {
      await request(app).post('/api/admin/login').send({ username: 'alice', password: 'bad' });
    }
    const res = await request(app).post('/api/admin/login').send({ username: 'alice', password: PASSWORD });
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe('RATE_LIMITED');
  });
});

describe('GET /api/admin/me', () => {
  it('returns the signed-in user', async () => {
    const agent = request.agent(app);
    await agent.post('/api/admin/login').send({ username: 'alice', password: PASSWORD });
    const res = await agent.get('/api/admin/me');
    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({ user_id: 1, username: 'alice', role: 'administrator' });
  });

  it('is never cached', async () => {
    const agent = request.agent(app);
    await agent.post('/api/admin/login').send({ username: 'alice', password: PASSWORD });
    const res = await agent.get('/api/admin/me');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('requires a session', async () => {
    const res = await request(app).get('/api/admin/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHENTICATED');
  });

  it.each([
    [
      'a forged signature',
      jwt.sign({ sub: '1' }, 'some-other-secret-that-is-long-enough!!', { algorithm: 'HS256' }),
    ],
    ['an expired token', jwt.sign({ sub: '1' }, SECRET, { algorithm: 'HS256', expiresIn: -10 })],
    ['an unsigned token', jwt.sign({ sub: '1' }, null, { algorithm: 'none' })],
    ['garbage', 'not-a-token'],
  ])('rejects %s', async (_label, token) => {
    const res = await request(app).get('/api/admin/me').set('Cookie', `admin_session=${token}`);
    expect(res.status).toBe(401);
  });

  it('rejects a valid token for an account that has been deleted', async () => {
    const agent = request.agent(app);
    await agent.post('/api/admin/login').send({ username: 'alice', password: PASSWORD });
    users.splice(0, 1);
    expect((await agent.get('/api/admin/me')).status).toBe(401);
  });

  it('ignores a token sent as a Bearer header', async () => {
    const token = jwt.sign({ sub: '1' }, SECRET, { algorithm: 'HS256' });
    const res = await request(app).get('/api/admin/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });
});

describe('POST /api/admin/logout', () => {
  it('clears the session cookie', async () => {
    const agent = request.agent(app);
    await agent.post('/api/admin/login').send({ username: 'alice', password: PASSWORD });
    const res = await agent.post('/api/admin/logout');
    expect(res.status).toBe(200);
    expect(sessionCookie(res)).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect((await agent.get('/api/admin/me')).status).toBe(401);
  });
});

describe('without an auth service', () => {
  it('does not mount admin routes', async () => {
    const plain = createApp({ repository: {}, logRequests: false });
    expect((await request(plain).post('/api/admin/login').send({})).status).toBe(404);
  });
});

describe('createAuthService', () => {
  it('refuses a short secret', () => {
    expect(() => createAuthService({ adminRepository: {}, jwtSecret: 'short' })).toThrow(/at least 32/);
  });
});

describe('review dashboard', () => {
  const STATS = { Pending: 2, Verified: 95, Rejected: 1, Flagged: 1, due_for_review: 25 };
  const ROW = {
    resource_id: 7,
    service_name: 'Food Bank',
    service_type: 'Food',
    city: 'Burnaby',
    verification_status: 'Pending',
    reviewed_at: null,
    reviewed_by: null,
  };
  let reviewRepository;
  let reviewApp;

  beforeEach(() => {
    reviewRepository = {
      stats: vi.fn(async () => STATS),
      listByStatus: vi.fn(async () => [ROW]),
      listDue: vi.fn(async () => [{ ...ROW, verification_status: 'Verified' }]),
      findWithHistory: vi.fn(async (id) =>
        id === 7 ? { resource: { resource_id: 7, service_name: 'Food Bank' }, history: [] } : null,
      ),
      updateDetails: vi.fn(async ({ resourceId, fields }) =>
        resourceId === 7
          ? {
              resource: { resource_id: 7, ...fields },
              changed: Object.keys(fields),
              review: { review_id: 51 },
            }
          : null,
      ),
      recordDecision: vi.fn(async (d) =>
        d.resourceId === 7 ? { review_id: 50, resource_id: 7, verification_status: d.status } : null,
      ),
    };
    const adminRepository = {
      findByUsername: vi.fn(async (u) => users.find((x) => x.username === u) ?? null),
      findById: vi.fn(async (id) => {
        const u = users.find((x) => x.user_id === id);
        return u ? { user_id: u.user_id, username: u.username, role: u.role } : null;
      }),
    };
    const authService = createAuthService({ adminRepository, jwtSecret: SECRET });
    reviewApp = createApp({ repository: {}, authService, reviewRepository, logRequests: false });
  });

  async function signedInAgent(username = 'alice') {
    const agent = request.agent(reviewApp);
    await agent.post('/api/admin/login').send({ username, password: PASSWORD });
    return agent;
  }

  it.each(['/api/admin/stats', '/api/admin/reviews', '/api/admin/reviews/due', '/api/admin/resources/7'])(
    'requires a session for %s',
    async (path) => {
      const res = await request(reviewApp).get(path);
      expect(res.status).toBe(401);
      expect(reviewRepository.stats).not.toHaveBeenCalled();
      expect(reviewRepository.listByStatus).not.toHaveBeenCalled();
      expect(reviewRepository.listDue).not.toHaveBeenCalled();
    },
  );

  it('returns the dashboard counts, uncached', async () => {
    const res = await (await signedInAgent()).get('/api/admin/stats');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ stats: STATS });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('lets moderators see the dashboard too', async () => {
    const res = await (await signedInAgent('mo')).get('/api/admin/stats');
    expect(res.status).toBe(200);
  });

  it('lists Pending and Flagged by default', async () => {
    const res = await (await signedInAgent()).get('/api/admin/reviews');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ statuses: ['Pending', 'Flagged'], count: 1, reviews: [ROW] });
    expect(reviewRepository.listByStatus).toHaveBeenCalledWith({
      statuses: ['Pending', 'Flagged'],
      limit: 200,
    });
  });

  it('filters by the statuses given', async () => {
    const res = await (await signedInAgent()).get('/api/admin/reviews?status=Rejected,Rejected');
    expect(res.status).toBe(200);
    expect(reviewRepository.listByStatus).toHaveBeenCalledWith({ statuses: ['Rejected'], limit: 200 });
  });

  it.each(['pending', 'Pending,Approved', ',', 'Pending&status=Flagged'])(
    'rejects an unknown status %j',
    async (status) => {
      const res = await (await signedInAgent()).get(`/api/admin/reviews?status=${status}`);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_STATUS');
      expect(reviewRepository.listByStatus).not.toHaveBeenCalled();
    },
  );

  it('lists resources due for their monthly review', async () => {
    const res = await (await signedInAgent()).get('/api/admin/reviews/due');
    expect(res.status).toBe(200);
    expect(res.body.count).toBe(1);
    expect(reviewRepository.listDue).toHaveBeenCalledWith({ limit: 200 });
  });

  it('is not mounted without a review repository', async () => {
    const agent = request.agent(app);
    await agent.post('/api/admin/login').send({ username: 'alice', password: PASSWORD });
    expect((await agent.get('/api/admin/stats')).status).toBe(404);
  });

  describe('GET /api/admin/resources/:id', () => {
    it('returns the resource, its history and the checklist', async () => {
      const res = await (await signedInAgent('mo')).get('/api/admin/resources/7');
      expect(res.status).toBe(200);
      expect(res.body.resource.service_name).toBe('Food Bank');
      expect(res.body.history).toEqual([]);
      expect(res.body.checklist_items).toHaveLength(7);
      expect(res.body.checklist_items[0]).toEqual({ id: 'org_active', label: expect.any(String) });
    });

    it('returns 404 for an unknown resource', async () => {
      const res = await (await signedInAgent()).get('/api/admin/resources/999');
      expect(res.status).toBe(404);
    });

    it.each(['0', '-1', '1.5', 'abc', '1e3', '2147483648', '99999999999999999999'])(
      'rejects the id %s',
      async (id) => {
        const res = await (await signedInAgent()).get(`/api/admin/resources/${id}`);
        expect(res.status).toBe(400);
        expect(res.body.error.code).toBe('INVALID_ID');
        expect(reviewRepository.findWithHistory).not.toHaveBeenCalled();
      },
    );
  });

  describe('POST /api/admin/resources/:id/reviews', () => {
    const REJECT = { verification_status: 'Rejected', rejection_reason: 'Closed permanently' };

    it('requires a session', async () => {
      const res = await request(reviewApp).post('/api/admin/resources/7/reviews').send(REJECT);
      expect(res.status).toBe(401);
      expect(reviewRepository.recordDecision).not.toHaveBeenCalled();
    });

    it('records the decision as the signed-in reviewer', async () => {
      const res = await (await signedInAgent('mo')).post('/api/admin/resources/7/reviews').send(REJECT);
      expect(res.status).toBe(201);
      expect(res.body.review).toMatchObject({ review_id: 50, verification_status: 'Rejected' });
      expect(reviewRepository.recordDecision).toHaveBeenCalledWith(
        expect.objectContaining({
          resourceId: 7,
          reviewerId: 2,
          status: 'Rejected',
          rejectionReason: 'Closed permanently',
        }),
      );
    });

    it('ignores a reviewer id sent in the body', async () => {
      await (
        await signedInAgent('mo')
      )
        .post('/api/admin/resources/7/reviews')
        .send({ ...REJECT, reviewed_by: 1, reviewerId: 1 });
      expect(reviewRepository.recordDecision.mock.calls[0][0].reviewerId).toBe(2);
    });

    it('returns 400 for an invalid decision without saving', async () => {
      const res = await (
        await signedInAgent()
      )
        .post('/api/admin/resources/7/reviews')
        .send({ verification_status: 'Verified', checklist: {} });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_DECISION');
      expect(reviewRepository.recordDecision).not.toHaveBeenCalled();
    });

    it('returns 404 for an unknown resource', async () => {
      const res = await (await signedInAgent()).post('/api/admin/resources/999/reviews').send(REJECT);
      expect(res.status).toBe(404);
    });
  });

  describe('PATCH /api/admin/resources/:id', () => {
    it('lets an administrator edit, recording them as the editor', async () => {
      const res = await (
        await signedInAgent('alice')
      )
        .patch('/api/admin/resources/7')
        .send({ contact_phone: '604-555-0100' });
      expect(res.status).toBe(200);
      expect(res.body.changed).toEqual(['contact_phone']);
      expect(reviewRepository.updateDetails).toHaveBeenCalledWith({
        resourceId: 7,
        editorId: 1,
        fields: { contact_phone: '604-555-0100' },
      });
    });

    it('does not let moderators edit', async () => {
      const res = await (
        await signedInAgent('mo')
      )
        .patch('/api/admin/resources/7')
        .send({ contact_phone: '604-555-0100' });
      expect(res.status).toBe(403);
      expect(reviewRepository.updateDetails).not.toHaveBeenCalled();
    });

    it('requires a session', async () => {
      const res = await request(reviewApp).patch('/api/admin/resources/7').send({ city: 'Surrey' });
      expect(res.status).toBe(401);
    });

    it('returns 400 for an invalid edit without saving', async () => {
      const res = await (await signedInAgent()).patch('/api/admin/resources/7').send({ service_name: '' });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_RESOURCE');
      expect(reviewRepository.updateDetails).not.toHaveBeenCalled();
    });

    it('returns 404 for an unknown resource', async () => {
      const res = await (await signedInAgent()).patch('/api/admin/resources/999').send({ city: 'Surrey' });
      expect(res.status).toBe(404);
    });

    it('lists the categories on the review endpoint', async () => {
      const res = await (await signedInAgent()).get('/api/admin/resources/7');
      expect(res.body.service_types).toContain('Senior Support');
    });
  });
});

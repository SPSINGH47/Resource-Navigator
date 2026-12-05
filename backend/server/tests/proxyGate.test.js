import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';

const SECRET = 'a-long-shared-secret-for-tests';

function fakeRepository() {
  return {
    searchText: vi.fn().mockResolvedValue([]),
    listCities: vi.fn().mockResolvedValue(['Surrey']),
    listServiceTypes: vi.fn().mockResolvedValue(['Food']),
    ping: vi.fn().mockResolvedValue(),
  };
}

const search = (agent, headers = {}) => agent.post('/api/search').set(headers).send({ query: '' }); // 400 before any AI or DB work, but rate-limited

describe('with PROXY_SECRET (production)', () => {
  let app;
  beforeEach(() => {
    app = createApp({ repository: fakeRepository(), proxySecret: SECRET, logRequests: false });
  });

  it.each([
    ['no secret', {}],
    ['a wrong secret', { 'x-proxy-secret': 'guess' }],
  ])('refuses /api requests with %s', async (_label, headers) => {
    for (const path of ['/api/cities', '/api/client-ip']) {
      const res = await request(app).get(path).set(headers);
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('DIRECT_ACCESS_FORBIDDEN');
    }
    expect((await request(app).post('/api/search').set(headers).send({ query: 'food' })).status).toBe(403);
  });

  it('accepts requests forwarded by Vercel and reads the IP Vercel set', async () => {
    const res = await request(app).get('/api/client-ip').set({
      'x-proxy-secret': SECRET,
      'x-vercel-forwarded-for': '203.0.113.7',
      'x-forwarded-for': '6.6.6.6',
    });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ip: '203.0.113.7' });
  });

  it('falls back to the connection address when the IP header is missing or invalid', async () => {
    const res = await request(app)
      .get('/api/client-ip')
      .set({ 'x-proxy-secret': SECRET, 'x-vercel-forwarded-for': 'not-an-ip' });
    expect(res.body.ip).toMatch(/127\.0\.0\.1|::1/);
  });

  it('keeps /health open for the hosting health check', async () => {
    expect((await request(app).get('/health')).status).toBe(200);
  });

  it('rate-limits each visitor separately, by the IP Vercel set', async () => {
    const a = { 'x-proxy-secret': SECRET, 'x-vercel-forwarded-for': '203.0.113.1' };
    const b = { 'x-proxy-secret': SECRET, 'x-vercel-forwarded-for': '203.0.113.2' };
    for (let i = 0; i < 30; i++) expect((await search(request(app), a)).status).toBe(400);
    expect((await search(request(app), a)).status).toBe(429);
    expect((await search(request(app), b)).status).toBe(400);
  });
});

describe('without PROXY_SECRET (local development)', () => {
  it('ignores X-Forwarded-For, so a faked IP cannot get around the limit', async () => {
    const app = createApp({ repository: fakeRepository(), logRequests: false });
    const codes = [];
    for (let i = 1; i <= 31; i++) {
      codes.push((await search(request(app), { 'x-forwarded-for': `1.2.3.${i}` })).status);
    }
    expect(codes.slice(0, 30).every((c) => c === 400)).toBe(true);
    expect(codes.at(30)).toBe(429);
  });

  it('ignores the Vercel IP header too when no secret proves the request came through Vercel', async () => {
    const app = createApp({ repository: fakeRepository(), logRequests: false });
    const res = await request(app).get('/api/client-ip').set({ 'x-vercel-forwarded-for': '203.0.113.9' });
    expect(res.body.ip).not.toBe('203.0.113.9');
  });
});

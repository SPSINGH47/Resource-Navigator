import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { AppStateProvider } from '../context/AppState.jsx';
import App from '../App.jsx';
import { mockFetch } from '../test/fixtures.js';

const USER = { user_id: 1, username: 'devadmin', role: 'administrator' };
const UNAUTH = {
  status: 401,
  body: { error: { code: 'UNAUTHENTICATED', message: 'Please sign in to continue.' } },
};

function renderAt(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AppStateProvider>
        <App />
      </AppStateProvider>
    </MemoryRouter>,
  );
}

const QUEUED = {
  resource_id: 7,
  service_name: 'Burnaby Food Bank',
  service_type: 'Food',
  city: 'Burnaby',
  verification_status: 'Pending',
  reviewed_at: null,
  reviewed_by: null,
  next_review_due: null,
};

let signedIn;
beforeEach(() => {
  signedIn = false;
  vi.stubGlobal(
    'fetch',
    mockFetch({
      'GET /api/cities': { body: { cities: [] } },
      'GET /api/admin/me': () => (signedIn ? { body: { user: USER } } : UNAUTH),
      'POST /api/admin/login': ({ body }) => {
        const { password } = JSON.parse(body);
        if (password !== 'right password') {
          return {
            status: 401,
            body: { error: { code: 'INVALID_CREDENTIALS', message: 'Invalid username or password.' } },
          };
        }
        signedIn = true;
        return { body: { user: USER } };
      },
      'GET /api/admin/stats': () =>
        signedIn
          ? { body: { stats: { Pending: 1, Flagged: 0, Rejected: 2, Verified: 96, due_for_review: 25 } } }
          : UNAUTH,
      'GET /api/admin/reviews': () =>
        signedIn ? { body: { statuses: ['Pending', 'Flagged'], count: 1, reviews: [QUEUED] } } : UNAUTH,
      'GET /api/admin/reviews/due': () => (signedIn ? { body: { count: 0, reviews: [] } } : UNAUTH),
      'POST /api/admin/logout': () => {
        signedIn = false;
        return { body: { status: 'ok' } };
      },
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

async function signIn(user, password) {
  await user.type(screen.getByLabelText('Username'), 'devadmin');
  await user.type(screen.getByLabelText('Password'), password);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('admin', () => {
  it('redirects to sign-in when there is no session', async () => {
    renderAt('/admin');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('signs in with JSON, sends cookies, and shows the dashboard', async () => {
    const user = userEvent.setup();
    renderAt('/admin/login');
    await signIn(user, 'right password');
    expect(await screen.findByRole('heading', { name: 'Welcome, devadmin' })).toBeInTheDocument();
    expect(screen.getByText('Administrator')).toBeInTheDocument();

    const [, options] = fetch.mock.calls.find(([url]) => url === '/api/admin/login');
    expect(JSON.parse(options.body)).toEqual({ username: 'devadmin', password: 'right password' });
    expect(options.credentials).toBe('include');
  });

  it('shows the error and clears the password on a failed sign-in', async () => {
    const user = userEvent.setup();
    renderAt('/admin/login');
    await signIn(user, 'wrong password');
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid username or password.');
    expect(screen.getByLabelText('Password')).toHaveValue('');
  });

  it('signs out and returns to the sign-in page', async () => {
    signedIn = true;
    const user = userEvent.setup();
    renderAt('/admin');
    await user.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    await waitFor(() => expect(signedIn).toBe(false));
  });

  it('shows the counts, the review queue and an empty due list', async () => {
    signedIn = true;
    renderAt('/admin');
    const pending = (await screen.findByText('Pending review')).closest('li');
    expect(within(pending).getByText('1')).toBeInTheDocument();
    expect(screen.getByText('96')).toBeInTheDocument();
    expect(screen.getByText('25 due for review')).toBeInTheDocument();

    const queue = await screen.findByRole('table', { name: 'Resources waiting for review' });
    const row = within(queue)
      .getByRole('rowheader', { name: /Burnaby Food Bank/ })
      .closest('tr');
    expect(within(row).getByText('Pending')).toBeInTheDocument();
    expect(within(row).getByText('Never')).toBeInTheDocument();

    expect(await screen.findByText('All verified listings are up to date')).toBeInTheDocument();
  });

  it('shows an error when the counts fail to load', async () => {
    signedIn = true;
    const base = fetch.getMockImplementation();
    fetch.mockImplementation(async (url, options) =>
      url === '/api/admin/stats'
        ? {
            ok: false,
            status: 403,
            json: async () => ({ error: { code: 'FORBIDDEN', message: 'No access.' } }),
          }
        : base(url, options),
    );
    renderAt('/admin');
    expect(await screen.findByRole('alert')).toHaveTextContent('No access.');
  });
});

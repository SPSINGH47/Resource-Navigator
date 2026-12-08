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

const ITEMS = [
  { id: 'org_active', label: 'The organization exists and is currently operating' },
  { id: 'phone', label: 'Phone number confirmed' },
];
const DETAIL = {
  resource: { ...QUEUED, description: 'Weekly groceries', contact_phone: '604-555-0100' },
  history: [
    {
      review_id: 3,
      verification_status: 'Pending',
      reviewed_at: '2026-12-01T10:00:00Z',
      reviewed_by: null,
      checklist: null,
      verification_evidence: null,
      rejection_reason: null,
      next_review_due: null,
    },
  ],
  checklist_items: ITEMS,
  service_types: ['Housing', 'Food'],
};

let saved;
let edits;
let role;
let signedIn;
beforeEach(() => {
  signedIn = false;
  saved = [];
  edits = [];
  role = 'administrator';
  vi.stubGlobal(
    'fetch',
    mockFetch({
      'GET /api/cities': { body: { cities: [] } },
      'GET /api/admin/me': () => (signedIn ? { body: { user: { ...USER, role } } } : UNAUTH),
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
      'GET /api/admin/resources/7': () => (signedIn ? { body: DETAIL } : UNAUTH),
      'PATCH /api/admin/resources/7': ({ body }) => {
        const fields = JSON.parse(body);
        edits.push(fields);
        return {
          body: {
            resource: { ...DETAIL.resource, ...fields },
            changed: Object.keys(fields),
            review: { review_id: 10, verification_status: 'Pending' },
          },
        };
      },
      'POST /api/admin/resources/7/reviews': ({ body }) => {
        saved.push(JSON.parse(body));
        return { status: 201, body: { review: { review_id: 9, resource_id: 7 } } };
      },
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

  it('opens the review page from the queue', async () => {
    signedIn = true;
    const user = userEvent.setup();
    renderAt('/admin');
    await user.click(await screen.findByRole('link', { name: 'Review Burnaby Food Bank' }));
    expect(await screen.findByRole('heading', { name: 'Burnaby Food Bank' })).toBeInTheDocument();
    expect(screen.getByText('Weekly groceries')).toBeInTheDocument();
    expect(screen.getByText('0 of 2 confirmed. All are required to verify.')).toBeInTheDocument();
  });

  it('will not verify until every item is checked and evidence is given', async () => {
    signedIn = true;
    const user = userEvent.setup();
    renderAt('/admin/resources/7');
    const approve = await screen.findByRole('button', { name: 'Approve and verify' });

    await user.click(screen.getByLabelText(ITEMS[0].label));
    await user.click(approve);
    expect(screen.getByRole('alert')).toHaveTextContent('Confirm every checklist item');

    await user.click(screen.getByLabelText(ITEMS[1].label));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await user.click(approve);
    expect(screen.getByRole('alert')).toHaveTextContent('Record the evidence');
    expect(saved).toEqual([]);

    await user.type(screen.getByLabelText('Evidence and notes'), 'Called the office');
    await user.click(approve);
    expect(await screen.findByRole('heading', { name: 'Welcome, devadmin' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('"Burnaby Food Bank" was verified.');
    expect(saved).toEqual([
      {
        verification_status: 'Verified',
        checklist: { org_active: true, phone: true },
        verification_evidence: 'Called the office',
        rejection_reason: null,
      },
    ]);
  });

  it('rejects with a reason', async () => {
    signedIn = true;
    const user = userEvent.setup();
    renderAt('/admin/resources/7');
    const reject = await screen.findByRole('button', { name: 'Reject' });
    await user.click(reject);
    expect(screen.getByRole('alert')).toHaveTextContent('Give a reason');

    await user.type(screen.getByLabelText('Reason for rejecting'), 'Closed in 2025');
    await user.click(reject);
    expect(await screen.findByText(/was rejected/)).toBeInTheDocument();
    expect(saved[0]).toMatchObject({
      verification_status: 'Rejected',
      checklist: { org_active: false, phone: false },
      rejection_reason: 'Closed in 2025',
    });
  });

  it('shows the server error and stays on the page', async () => {
    signedIn = true;
    const base = fetch.getMockImplementation();
    fetch.mockImplementation(async (url, options) =>
      options?.method === 'POST' && url === '/api/admin/resources/7/reviews'
        ? {
            ok: false,
            status: 400,
            json: async () => ({ error: { code: 'INVALID_DECISION', message: 'Server said no.' } }),
          }
        : base(url, options),
    );
    const user = userEvent.setup();
    renderAt('/admin/resources/7');
    await user.type(await screen.findByLabelText('Evidence and notes'), 'Phone disconnected');
    await user.click(screen.getByRole('button', { name: 'Flag for follow-up' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Server said no.');
    expect(screen.getByRole('heading', { name: 'Burnaby Food Bank' })).toBeInTheDocument();
  });

  it('lets an administrator edit details, sending only what changed', async () => {
    signedIn = true;
    const user = userEvent.setup();
    renderAt('/admin/resources/7');
    await user.click(await screen.findByRole('button', { name: 'Edit details' }));
    expect(screen.getByLabelText('Category (required)')).toHaveValue('Food');

    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Nothing has changed yet.');

    const phone = screen.getByLabelText('Phone');
    await user.clear(phone);
    await user.type(phone, '604-555-0199');
    expect(screen.getByText('1 field changed')).toBeInTheDocument();
    const loads = () =>
      fetch.mock.calls.filter(
        ([url, options]) => url === '/api/admin/resources/7' && options.method === 'GET',
      ).length;
    const loadsBefore = loads();
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText(/Changes saved. This listing is now Pending review/)).toBeInTheDocument();
    expect(edits).toEqual([{ contact_phone: '604-555-0199' }]);
    // The listing was loaded again after saving.
    await waitFor(() => expect(loads()).toBe(loadsBefore + 1));
  });

  it('does not let an administrator save an empty required field', async () => {
    signedIn = true;
    const user = userEvent.setup();
    renderAt('/admin/resources/7');
    await user.click(await screen.findByRole('button', { name: 'Edit details' }));
    await user.clear(screen.getByLabelText('Name (required)'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Name is required.');
    expect(edits).toEqual([]);
  });

  it('cancels editing without saving', async () => {
    signedIn = true;
    const user = userEvent.setup();
    renderAt('/admin/resources/7');
    await user.click(await screen.findByRole('button', { name: 'Edit details' }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('heading', { name: 'Listing details' })).toBeInTheDocument();
    expect(edits).toEqual([]);
  });

  it('does not offer editing to moderators', async () => {
    signedIn = true;
    role = 'moderator';
    renderAt('/admin/resources/7');
    expect(await screen.findByRole('heading', { name: 'Listing details' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit details' })).not.toBeInTheDocument();
  });
});

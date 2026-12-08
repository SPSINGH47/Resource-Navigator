import { Link, useLocation } from 'react-router-dom';
import { CalendarClock, CircleCheck, ClipboardCheck } from 'lucide-react';
import { api } from '../api/client.js';
import { useApi } from '../lib/useApi.js';
import { ErrorMessage } from '../components/Status.jsx';
import { useAdminSession } from './adminSessionContext.js';
import { ReviewTable } from './ReviewTable.jsx';

// Counts by each resource's latest review status (GET /api/admin/stats).
const STATS = [
  { key: 'Pending', label: 'Pending review', dot: 'bg-amber-500' },
  { key: 'Flagged', label: 'Flagged', dot: 'bg-orange-500' },
  { key: 'Rejected', label: 'Rejected', dot: 'bg-red-500' },
  { key: 'Verified', label: 'Verified', dot: 'bg-emerald-500' },
];

function StatCards() {
  const result = useApi('admin-stats', api.admin.stats);
  if (result.status === 'error') return <ErrorMessage error={result.error} />;
  const stats = result.status === 'done' ? result.data.stats : null;
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-busy={!stats}>
      {STATS.map((s) => (
        <li key={s.key} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <p className="flex items-center gap-2 text-sm font-medium text-slate-500">
            <span className={`size-2 rounded-full ${s.dot}`} aria-hidden="true" />
            {s.label}
          </p>
          {stats ? (
            <p className="mt-2 text-3xl font-bold text-slate-900">{stats[s.key]}</p>
          ) : (
            <p className="mt-2 h-9 w-12 animate-pulse rounded bg-slate-100" aria-label="Loading" />
          )}
          {s.key === 'Verified' && stats?.due_for_review > 0 && (
            <p className="mt-1 text-xs font-medium text-amber-700">{stats.due_for_review} due for review</p>
          )}
        </li>
      ))}
    </ul>
  );
}

function Section({ id, title, description, children }) {
  return (
    <section
      aria-labelledby={id}
      className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8"
    >
      <h2 id={id} className="text-xl font-bold text-slate-900">
        {title}
      </h2>
      <p className="mt-1 text-sm text-slate-600">{description}</p>
      {children}
    </section>
  );
}

function EmptyState({ icon: Icon, title, children }) {
  return (
    <div className="mt-6 rounded-xl border border-dashed border-slate-300 p-10 text-center">
      <Icon className="mx-auto size-10 text-slate-300" aria-hidden="true" />
      <p className="mt-3 font-semibold text-slate-700">{title}</p>
      <p className="mt-1 text-sm text-slate-500">{children}</p>
    </div>
  );
}

/** Loading, error, empty and table states for one review list. */
function ReviewList({ apiKey, fetcher, caption, columns, empty }) {
  const result = useApi(apiKey, fetcher);
  if (result.status === 'loading') {
    return <div className="mt-6 h-24 animate-pulse rounded-xl bg-slate-100" aria-label="Loading" />;
  }
  if (result.status === 'error') {
    return (
      <div className="mt-6">
        <ErrorMessage error={result.error} />
      </div>
    );
  }
  const { reviews } = result.data;
  return reviews.length ? <ReviewTable caption={caption} rows={reviews} columns={columns} /> : empty;
}

export default function AdminDashboard() {
  const { user } = useAdminSession();
  // Set by the review page after a decision is saved.
  const notice = useLocation().state?.notice;
  return (
    <div className="mx-auto max-w-6xl px-4 py-10">
      {notice && (
        <p
          role="status"
          className="mb-6 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-800"
        >
          <CircleCheck className="size-5 shrink-0" aria-hidden="true" />
          {notice}
        </p>
      )}
      <h1 className="text-3xl font-bold text-slate-900">Welcome, {user.username}</h1>
      <p className="mt-2 mb-8 text-slate-600">Review and manage community resource listings.</p>

      <StatCards />

      <Section
        id="queue-heading"
        title="Review queue"
        description="Pending and flagged listings, longest-waiting first. They are hidden from the public until verified."
      >
        <ReviewList
          apiKey="admin-queue"
          fetcher={api.admin.reviews}
          caption="Resources waiting for review"
          columns={['status', 'reviewed', 'action']}
          empty={
            <EmptyState icon={ClipboardCheck} title="Nothing waiting for review">
              New and flagged listings will appear here.
            </EmptyState>
          }
        />
      </Section>

      <Section
        id="due-heading"
        title="Due for monthly review"
        description="Verified listings whose review date has passed, oldest first. They stay public until a reviewer changes their status."
      >
        <ReviewList
          apiKey="admin-due"
          fetcher={api.admin.dueReviews}
          caption="Verified resources due for review"
          columns={['due', 'reviewed', 'action']}
          empty={
            <EmptyState icon={CalendarClock} title="All verified listings are up to date">
              Listings appear here once their monthly review date passes.
            </EmptyState>
          }
        />
      </Section>

      <p className="mt-8 text-sm text-slate-500">
        <Link to="/" className="font-semibold text-blue-700 hover:underline">
          View the public site
        </Link>
      </p>
    </div>
  );
}

import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, CircleCheck, Flag, History, Pencil, XCircle } from 'lucide-react';
import { api } from '../api/client.js';
import { useApi } from '../lib/useApi.js';
import { displayHost, formatDate, safeUrl } from '../lib/format.js';
import { CategoryBadge } from '../components/Badges.jsx';
import { ErrorMessage } from '../components/Status.jsx';
import { ReviewStatusBadge } from './ReviewTable.jsx';
import { useAdminSession } from './adminSessionContext.js';
import EditDetailsForm from './EditDetailsForm.jsx';

const card = 'mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8';
const textareaClass =
  'mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none';

const DONE_MESSAGE = {
  Verified: 'verified. It is public and due for review again in one month.',
  Flagged: 'flagged. It is hidden from the public until it is verified again.',
  Rejected: 'rejected. It is hidden from the public.',
};

function Detail({ label, children }) {
  return (
    <div>
      <dt className="text-xs font-semibold tracking-wide text-slate-500 uppercase">{label}</dt>
      <dd className="mt-0.5 whitespace-pre-line text-slate-800">
        {children || <span className="text-slate-400">Not listed</span>}
      </dd>
    </div>
  );
}

function ListingDetails({ resource: r, serviceTypes, canEdit, onEdited }) {
  const [editing, setEditing] = useState(false);
  const url = safeUrl(r.official_url);
  return (
    <section aria-labelledby="details-heading" className={card}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="details-heading" className="text-xl font-bold text-slate-900">
            {editing ? 'Edit listing details' : 'Listing details'}
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            {editing
              ? 'Fix anything that is wrong or out of date.'
              : 'Check each of these against the official source.'}
          </p>
        </div>
        {canEdit && !editing && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-slate-100 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
          >
            <Pencil className="size-4" aria-hidden="true" />
            Edit details
          </button>
        )}
      </div>
      {editing ? (
        <EditDetailsForm
          resource={r}
          serviceTypes={serviceTypes}
          onCancel={() => setEditing(false)}
          onSaved={onEdited}
        />
      ) : (
        <dl className="mt-6 grid gap-6 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Detail label="Description">{r.description}</Detail>
          </div>
          <Detail label="Address">{r.physical_address && `${r.physical_address}, ${r.city}`}</Detail>
          <Detail label="Phone">{r.contact_phone}</Detail>
          <Detail label="Hours">{r.operating_hours}</Detail>
          <Detail label="Eligibility">{r.eligibility_criteria}</Detail>
          <Detail label="Languages">{r.language_support}</Detail>
          <Detail label="Official website">
            {url && (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold text-blue-700 underline-offset-2 hover:underline"
              >
                {displayHost(url)}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            )}
          </Detail>
        </dl>
      )}
    </section>
  );
}

function DecisionForm({ resource, items, onSaved }) {
  const [checked, setChecked] = useState({});
  const [evidence, setEvidence] = useState('');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  // Any edit clears the last message, so it never describes a form that has changed.
  function edit(setter) {
    return (value) => {
      setter(value);
      setError(null);
    };
  }

  const confirmed = items.filter((item) => checked[item.id]).length;
  const allConfirmed = confirmed === items.length;

  // Same rules as the backend (services/reviewDecision.js), so the reviewer hears
  // about a missing field straight away. The backend still checks everything.
  function problem(status) {
    if (status === 'Verified' && !allConfirmed)
      return 'Confirm every checklist item before verifying this listing.';
    if (status === 'Verified' && !evidence.trim())
      return 'Record the evidence you checked before verifying this listing.';
    if (status === 'Flagged' && !evidence.trim())
      return 'Add a note in "Evidence and notes" explaining what needs to be checked.';
    if (status === 'Rejected' && !reason.trim()) return 'Give a reason for rejecting this listing.';
    return null;
  }

  async function decide(status) {
    const message = problem(status);
    if (message) {
      setError({ message });
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await api.admin.recordReview(resource.resource_id, {
        verification_status: status,
        checklist: Object.fromEntries(items.map((item) => [item.id, Boolean(checked[item.id])])),
        verification_evidence: evidence.trim() || null,
        rejection_reason: status === 'Rejected' ? reason.trim() : null,
      });
      onSaved(status);
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  }

  const button =
    'inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60';

  return (
    <section aria-labelledby="decision-heading" className={card}>
      <h2 id="decision-heading" className="text-xl font-bold text-slate-900">
        Record a decision
      </h2>
      <p className="mt-1 text-sm text-slate-600">
        Each decision is saved as a new review. Earlier reviews are kept as history.
      </p>

      <form className="mt-6 space-y-6" onSubmit={(e) => e.preventDefault()} noValidate>
        <fieldset>
          <legend className="font-semibold text-slate-900">Verification checklist</legend>
          <p className="mt-1 text-sm text-slate-500" aria-live="polite">
            {confirmed} of {items.length} confirmed. All are required to verify.
          </p>
          <ul className="mt-3 space-y-1">
            {items.map((item) => (
              <li key={item.id}>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-2 hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={Boolean(checked[item.id])}
                    onChange={(e) => edit(setChecked)((c) => ({ ...c, [item.id]: e.target.checked }))}
                    className="size-5 shrink-0 rounded accent-blue-700"
                  />
                  <span className="text-slate-800">{item.label}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>

        <div>
          <label htmlFor="review-evidence" className="font-semibold text-slate-900">
            Evidence and notes
          </label>
          <p id="review-evidence-hint" className="mt-1 text-sm text-slate-500">
            Required to verify or flag. For example: &ldquo;211 BC listing and official contact page, Dec
            2026&rdquo;.
          </p>
          <textarea
            id="review-evidence"
            aria-describedby="review-evidence-hint"
            rows={3}
            maxLength={2000}
            value={evidence}
            onChange={(e) => edit(setEvidence)(e.target.value)}
            className={textareaClass}
          />
        </div>

        <div>
          <label htmlFor="review-reason" className="font-semibold text-slate-900">
            Reason for rejecting
          </label>
          <p id="review-reason-hint" className="mt-1 text-sm text-slate-500">
            Only needed to reject. For example: &ldquo;Organization closed in 2025&rdquo;.
          </p>
          <textarea
            id="review-reason"
            aria-describedby="review-reason-hint"
            rows={2}
            maxLength={1000}
            value={reason}
            onChange={(e) => edit(setReason)(e.target.value)}
            className={textareaClass}
          />
        </div>

        {error && <ErrorMessage error={error} />}

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            disabled={saving}
            onClick={() => decide('Verified')}
            className={`${button} bg-emerald-600 text-white hover:bg-emerald-700 focus-visible:outline-emerald-600`}
          >
            <CircleCheck className="size-4" aria-hidden="true" />
            Approve and verify
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => decide('Flagged')}
            className={`${button} bg-white text-orange-800 ring-1 ring-orange-300 hover:bg-orange-50 focus-visible:outline-orange-600`}
          >
            <Flag className="size-4" aria-hidden="true" />
            Flag for follow-up
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => decide('Rejected')}
            className={`${button} bg-white text-red-700 ring-1 ring-red-300 hover:bg-red-50 focus-visible:outline-red-600`}
          >
            <XCircle className="size-4" aria-hidden="true" />
            Reject
          </button>
        </div>
        {saving && (
          <p role="status" className="text-sm text-slate-500">
            Saving…
          </p>
        )}
      </form>
    </section>
  );
}

function ReviewHistory({ history, items }) {
  return (
    <section aria-labelledby="history-heading" className={card}>
      <h2 id="history-heading" className="flex items-center gap-2 text-xl font-bold text-slate-900">
        <History className="size-5 text-slate-400" aria-hidden="true" />
        Review history
      </h2>
      {history.length === 0 ? (
        <p className="mt-4 text-slate-500">This listing has never been reviewed.</p>
      ) : (
        <ol className="mt-4 divide-y divide-slate-100">
          {history.map((h, i) => {
            const answers = h.checklist ? Object.values(h.checklist).filter(Boolean).length : null;
            return (
              <li key={h.review_id} className="py-4">
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <ReviewStatusBadge status={h.verification_status} />
                  {i === 0 && <span className="text-xs font-semibold text-slate-500">Current</span>}
                  <span className="text-slate-700">
                    {formatDate(h.reviewed_at) ?? 'Not yet reviewed'}
                    {h.reviewed_by && ` by ${h.reviewed_by}`}
                  </span>
                  {answers !== null && (
                    <span className="text-slate-500">
                      Checklist {answers}/{items.length}
                    </span>
                  )}
                  {h.next_review_due && (
                    <span className="text-slate-500">Next review {formatDate(h.next_review_due)}</span>
                  )}
                </p>
                {h.verification_evidence && (
                  <p className="mt-2 text-sm whitespace-pre-line text-slate-700">{h.verification_evidence}</p>
                )}
                {h.rejection_reason && (
                  <p className="mt-2 text-sm text-red-700">Reason: {h.rejection_reason}</p>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

export default function AdminReview() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAdminSession();
  // Bumped after an edit, to load the listing and its history again.
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState(null);
  const result = useApi(`admin-resource:${id}:${version}`, () => api.admin.getResource(id));

  const back = (
    <Link
      to="/admin"
      className="inline-flex min-h-11 items-center gap-1.5 rounded-lg text-sm font-semibold text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-blue-600"
    >
      <ArrowLeft className="size-4" aria-hidden="true" />
      Back to dashboard
    </Link>
  );

  if (result.status === 'loading') {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10">
        {back}
        <p className="mt-6 text-slate-500" role="status">
          Loading listing…
        </p>
      </div>
    );
  }
  if (result.status === 'error') {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10">
        {back}
        <div className="mt-6">
          <ErrorMessage error={result.error} />
        </div>
      </div>
    );
  }

  const { resource, history, checklist_items: items, service_types: serviceTypes } = result.data;
  const current = history[0]?.verification_status ?? 'Pending';

  function onSaved(status) {
    // The buttons are at the bottom of a long page; the confirmation is at the top of the dashboard.
    window.scrollTo(0, 0);
    navigate('/admin', { state: { notice: `"${resource.service_name}" was ${DONE_MESSAGE[status]}` } });
  }

  function onEdited({ changed }) {
    window.scrollTo(0, 0);
    setNotice(
      changed.length
        ? 'Changes saved. This listing is now Pending review and hidden from the public until it is verified again.'
        : 'Nothing was different, so nothing was changed.',
    );
    setVersion((v) => v + 1);
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      {back}
      {notice && (
        <p
          role="status"
          className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm font-medium text-emerald-800"
        >
          <CircleCheck className="size-5 shrink-0" aria-hidden="true" />
          {notice}
        </p>
      )}
      <h1 className="mt-4 text-3xl font-bold text-slate-900">{resource.service_name}</h1>
      <p className="mt-3 flex flex-wrap items-center gap-2 text-sm text-slate-600">
        <CategoryBadge serviceType={resource.service_type} />
        <ReviewStatusBadge status={current} />
        <span>{resource.city}</span>
      </p>

      <ListingDetails
        resource={resource}
        serviceTypes={serviceTypes}
        canEdit={user.role === 'administrator'}
        onEdited={onEdited}
      />
      <DecisionForm resource={resource} items={items} onSaved={onSaved} />
      <ReviewHistory history={history} items={items} />
    </div>
  );
}

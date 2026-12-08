import { Link } from 'react-router-dom';
import { CategoryBadge } from '../components/Badges.jsx';
import { formatDate } from '../lib/format.js';

const STATUS_STYLE = {
  Pending: 'bg-amber-50 text-amber-800 ring-amber-600/20',
  Flagged: 'bg-orange-50 text-orange-800 ring-orange-600/20',
  Rejected: 'bg-red-50 text-red-700 ring-red-600/20',
  Verified: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20',
};

export function ReviewStatusBadge({ status }) {
  return (
    <span
      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ${STATUS_STYLE[status] ?? 'bg-slate-100 text-slate-700 ring-slate-300'}`}
    >
      {status}
    </span>
  );
}

const COLUMNS = {
  status: { label: 'Status', cell: (r) => <ReviewStatusBadge status={r.verification_status} /> },
  reviewed: {
    label: 'Last reviewed',
    cell: (r) =>
      r.reviewed_at ? (
        <>
          {formatDate(r.reviewed_at)}
          {r.reviewed_by && <span className="block text-xs text-slate-500">by {r.reviewed_by}</span>}
        </>
      ) : (
        <span className="text-slate-400">Never</span>
      ),
  },
  due: { label: 'Review due', cell: (r) => formatDate(r.next_review_due) ?? '—' },
  action: {
    label: <span className="sr-only">Actions</span>,
    cell: (r) => (
      <Link
        to={`/admin/resources/${r.resource_id}`}
        aria-label={`Review ${r.service_name}`}
        className="inline-flex min-h-11 items-center rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
      >
        Review
      </Link>
    ),
  },
};

/**
 * A table of resources and their latest review.
 * @param {{caption: string, rows: object[], columns: Array<keyof typeof COLUMNS>}} props
 */
export function ReviewTable({ caption, rows, columns }) {
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-xl text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-slate-200 text-xs tracking-wide text-slate-500 uppercase">
            <th scope="col" className="py-3 pr-4 font-semibold">
              Resource
            </th>
            <th scope="col" className="py-3 pr-4 font-semibold">
              City
            </th>
            {columns.map((c) => (
              <th key={c} scope="col" className="py-3 pr-4 font-semibold">
                {COLUMNS[c].label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r) => (
            <tr key={r.resource_id} className="align-middle">
              <th scope="row" className="py-3 pr-4 font-normal">
                <span className="block font-semibold text-slate-900">{r.service_name}</span>
                <span className="mt-1 inline-block">
                  <CategoryBadge serviceType={r.service_type} />
                </span>
              </th>
              <td className="py-3 pr-4 text-slate-700">{r.city}</td>
              {columns.map((c) => (
                <td key={c} className="py-3 pr-4 text-slate-700">
                  {COLUMNS[c].cell(r)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

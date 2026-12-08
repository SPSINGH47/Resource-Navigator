import { useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { api } from '../api/client.js';
import { ErrorMessage } from '../components/Status.jsx';

const inputClass =
  'mt-1.5 block w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base text-slate-900 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none';

// Same fields and limits as the backend (services/resourceEdit.js), which still checks everything.
const FIELDS = [
  { name: 'service_name', label: 'Name', max: 200, required: true, wide: true },
  { name: 'service_type', label: 'Category', select: true, required: true },
  { name: 'city', label: 'City', max: 100, required: true },
  { name: 'description', label: 'Description', max: 2000, rows: 4, wide: true },
  { name: 'physical_address', label: 'Address', max: 300 },
  { name: 'contact_phone', label: 'Phone', max: 200 },
  { name: 'official_url', label: 'Official website', max: 500, type: 'url', wide: true },
  { name: 'operating_hours', label: 'Hours', max: 1000, rows: 3 },
  { name: 'eligibility_criteria', label: 'Eligibility', max: 1000, rows: 3 },
  { name: 'language_support', label: 'Languages', max: 500, wide: true },
];

/**
 * Administrator-only form to fix a listing's details. Sends only the fields that changed.
 * @param {{resource: object, serviceTypes: string[], onSaved: (result: object) => void, onCancel: () => void}} props
 */
export default function EditDetailsForm({ resource, serviceTypes, onSaved, onCancel }) {
  const [values, setValues] = useState(() =>
    Object.fromEntries(FIELDS.map((f) => [f.name, resource[f.name] ?? ''])),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const changes = Object.fromEntries(
    FIELDS.filter((f) => values[f.name].trim() !== (resource[f.name] ?? '').trim()).map((f) => [
      f.name,
      values[f.name],
    ]),
  );
  const changedCount = Object.keys(changes).length;

  async function onSubmit(event) {
    event.preventDefault();
    const missing = FIELDS.find((f) => f.required && !values[f.name].trim());
    if (missing) {
      setError({ message: `${missing.label} is required.` });
      return;
    }
    if (!changedCount) {
      setError({ message: 'Nothing has changed yet.' });
      return;
    }
    setSaving(true);
    setError(null);
    try {
      onSaved(await api.admin.updateResource(resource.resource_id, changes));
    } catch (err) {
      setError(err);
      setSaving(false);
    }
  }

  function field(f) {
    const id = `edit-${f.name}`;
    const common = {
      id,
      name: f.name,
      value: values[f.name],
      required: f.required,
      onChange: (e) => {
        setValues((v) => ({ ...v, [f.name]: e.target.value }));
        setError(null);
      },
      className: inputClass,
    };
    let control;
    if (f.select) {
      // Keep an unexpected stored value selectable, so opening the form never changes it.
      const options = serviceTypes.includes(values[f.name])
        ? serviceTypes
        : [values[f.name], ...serviceTypes];
      control = (
        <select {...common} className={`${inputClass} min-h-11`}>
          {options.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      );
    } else if (f.rows) {
      control = <textarea {...common} rows={f.rows} maxLength={f.max} />;
    } else {
      control = (
        <input {...common} type={f.type ?? 'text'} maxLength={f.max} className={`${inputClass} min-h-11`} />
      );
    }
    return (
      <div key={f.name} className={f.wide ? 'sm:col-span-2' : undefined}>
        <label htmlFor={id} className="text-sm font-semibold text-slate-900">
          {f.label}
          {f.required && <span className="text-slate-500"> (required)</span>}
        </label>
        {control}
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="mt-6">
      <div className="grid gap-5 sm:grid-cols-2">{FIELDS.map(field)}</div>

      <p className="mt-6 flex gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        <TriangleAlert className="size-5 shrink-0" aria-hidden="true" />
        Saving changes puts this listing back to Pending review. It will be hidden from the public until
        someone verifies it again.
      </p>

      {error && (
        <div className="mt-4">
          <ErrorMessage error={error} />
        </div>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex min-h-11 items-center rounded-xl bg-blue-700 px-5 text-sm font-semibold text-white hover:bg-blue-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:opacity-60"
        >
          {saving ? 'Saving…' : 'Save changes'}
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={onCancel}
          className="inline-flex min-h-11 items-center rounded-xl bg-slate-100 px-5 text-sm font-semibold text-slate-700 hover:bg-slate-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-500"
        >
          Cancel
        </button>
        <span className="text-sm text-slate-500" aria-live="polite">
          {changedCount === 1 ? '1 field changed' : `${changedCount} fields changed`}
        </span>
      </div>
    </form>
  );
}

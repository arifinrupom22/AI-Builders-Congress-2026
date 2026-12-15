/**
 * Shared "which documents should this work on?" picker.
 *
 * An empty selection means "all indexed documents", which is what both the AI
 * Teacher and the quiz generator do server-side when no ids are sent.
 *
 * The labels follow the app language: a student reading the interface in Bangla
 * sees the scope picker in Bangla too, not an English island inside the page.
 */
import { useMemo, useState } from 'react';
import { useApp } from '../store/AppContext.jsx';
import { Icon } from './Icons.jsx';

/** Bangla labels for the words the pages pass in. */
const BN = {
  documents: 'নথি',
  Searching: 'খোঁজা হচ্ছে',
  'Building from': 'তৈরি হচ্ছে',
  Visualising: 'ভিজ্যুয়াল তৈরি হচ্ছে',
  Summarising: 'সারসংক্ষেপ তৈরি হচ্ছে',
  'Search documents': 'নথি খুঁজুন',
  'Select all': 'সব বাছুন',
  'Clear selection': 'নির্বাচন মুছুন',
  'Showing all indexed documents': 'সব সূচিবদ্ধ নথি দেখানো হচ্ছে',
};

export function ScopePicker({ materials, selected, onChange, noun = 'documents', verb = 'Searching' }) {
  const { language } = useApp();
  const bn = language === 'bn';
  const nounLabel = bn ? (BN[noun] ?? noun) : noun;
  const verbLabel = bn ? (BN[verb] ?? verb) : verb;
  const [query, setQuery] = useState('');

  const ready = materials.filter((m) => m.status === 'ready');
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return ready;
    return ready.filter((material) => String(material.name ?? '').toLowerCase().includes(needle));
  }, [ready, query]);
  if (ready.length === 0) return null;

  const selectedNames = ready.filter((m) => selected.includes(m.id)).map((m) => m.name);

  const toggle = (id) => {
    onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  };

  const summary =
    selected.length === 0
      ? bn
        ? `${verbLabel} সব ${ready.length}টি সূচিবদ্ধ ${nounLabel}`
        : `${verbLabel} all ${ready.length} indexed ${noun}`
      : bn
        ? `${verbLabel} ${selected.length}টি নির্বাচিত ${nounLabel}: ${selectedNames.slice(0, 2).join(', ')}${selectedNames.length > 2 ? '…' : ''}`
        : `${verbLabel} ${selected.length} selected ${noun}: ${selectedNames.slice(0, 2).join(', ')}${selectedNames.length > 2 ? '…' : ''}`;

  const passageMeta = (count) => (bn ? `${count}টি অনুচ্ছেদ` : `${count} passage${count === 1 ? '' : 's'}`);

  return (
    <details className="scope">
      <summary className="scope__summary">
        <Icon name="library" size={15} />
        <span>{summary}</span>
        <Icon name="chevronDown" size={14} className="scope__chevron" />
      </summary>
      <div className="scope__body">
        {ready.length > 4 ? (
          <input
            className="scope__search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={bn ? BN['Search documents'] : 'Search documents'}
            aria-label={bn ? BN['Search documents'] : 'Search documents'}
          />
        ) : null}
        <div className="scope__actions">
          <button
            type="button"
            className="scope__action"
            onClick={() => onChange(ready.map((material) => material.id))}
          >
            {bn ? BN['Select all'] : 'Select all'}
          </button>
          <button type="button" className="scope__action" onClick={() => onChange([])}>
            {bn ? BN['Clear selection'] : 'Clear selection'}
          </button>
          {selected.length > 0 ? (
            <span className="scope__selected">{selectedNames.join(', ')}</span>
          ) : (
            <span className="scope__selected">{bn ? BN['Showing all indexed documents'] : 'Showing all indexed documents'}</span>
          )}
        </div>
        <label className="scope__option">
          <input type="checkbox" checked={selected.length === 0} onChange={() => onChange([])} />
          <span>{bn ? `সব সূচিবদ্ধ ${nounLabel}` : `All indexed ${noun}`}</span>
          <span className="scope__meta">
            {passageMeta(ready.reduce((sum, m) => sum + (m.passageCount || 0), 0))}
          </span>
        </label>
        {visible.length === 0 ? (
          <p className="scope__empty">{bn ? 'কোনো নথি মেলেনি।' : 'No document matches that search.'}</p>
        ) : null}
        {visible.map((material) => (
          <label key={material.id} className="scope__option">
            <input type="checkbox" checked={selected.includes(material.id)} onChange={() => toggle(material.id)} />
            <span className="scope__name">{material.name}</span>
            <span className="scope__meta">{passageMeta(material.passageCount ?? 0)}</span>
          </label>
        ))}
      </div>
    </details>
  );
}

export default ScopePicker;

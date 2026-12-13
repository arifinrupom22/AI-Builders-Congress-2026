/**
 * Shared "which documents should this work on?" picker.
 *
 * An empty selection means "all indexed documents", which is what both the AI
 * Teacher and the quiz generator do server-side when no ids are sent.
 *
 * The labels follow the app language: a student reading the interface in Bangla
 * sees the scope picker in Bangla too, not an English island inside the page.
 */
import { useApp } from '../store/AppContext.jsx';
import { Icon } from './Icons.jsx';

/** Bangla labels for the words the pages pass in. */
const BN = {
  documents: 'নথি',
  Searching: 'খোঁজা হচ্ছে',
  'Building from': 'তৈরি হচ্ছে',
  Visualising: 'ভিজ্যুয়াল তৈরি হচ্ছে',
  Summarising: 'সারসংক্ষেপ তৈরি হচ্ছে',
};

export function ScopePicker({ materials, selected, onChange, noun = 'documents', verb = 'Searching' }) {
  const { language } = useApp();
  const bn = language === 'bn';
  const nounLabel = bn ? (BN[noun] ?? noun) : noun;
  const verbLabel = bn ? (BN[verb] ?? verb) : verb;

  const ready = materials.filter((m) => m.status === 'ready');
  if (ready.length === 0) return null;

  const toggle = (id) => {
    onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  };

  const summary =
    selected.length === 0
      ? bn
        ? `${verbLabel} সব ${ready.length}টি সূচিবদ্ধ ${nounLabel}`
        : `${verbLabel} all ${ready.length} indexed ${noun}`
      : bn
        ? `${verbLabel} ${selected.length}টি নির্বাচিত ${nounLabel}`
        : `${verbLabel} ${selected.length} selected ${noun}`;

  const passageMeta = (count) => (bn ? `${count}টি অনুচ্ছেদ` : `${count} passage${count === 1 ? '' : 's'}`);

  return (
    <details className="scope">
      <summary className="scope__summary">
        <Icon name="library" size={15} />
        <span>{summary}</span>
        <Icon name="chevronDown" size={14} className="scope__chevron" />
      </summary>
      <div className="scope__body">
        <label className="scope__option">
          <input type="checkbox" checked={selected.length === 0} onChange={() => onChange([])} />
          <span>{bn ? `সব সূচিবদ্ধ ${nounLabel}` : `All indexed ${noun}`}</span>
          <span className="scope__meta">
            {passageMeta(ready.reduce((sum, m) => sum + (m.passageCount || 0), 0))}
          </span>
        </label>
        {ready.map((material) => (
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

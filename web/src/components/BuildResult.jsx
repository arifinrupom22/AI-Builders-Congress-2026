/**
 * The card the AI Teacher shows when it built something.
 *
 * A chat answer that only says "done" is not useful: the student needs the
 * artefact's name, its size and a way in. This card carries those three things
 * and nothing else. It is the same card in the chat thread and on the answer
 * page, because both read the same stored `build` object.
 */
import { Icon } from './Icons.jsx';

const TYPES = {
  flashcards: { icon: 'cards', en: 'Flashcard deck', bn: 'ফ্ল্যাশকার্ড ডেক' },
  summary: { icon: 'file', en: 'Study summary', bn: 'পড়ার সারসংক্ষেপ' },
  visual: { icon: 'sitemap', en: 'Visual map', bn: 'ভিজ্যুয়াল ম্যাপ' },
};

export function BuildResult({ build, bn = false }) {
  if (!build) return null;
  const meta = TYPES[build.type] ?? { icon: 'sparkles', en: 'Study material', bn: 'পড়ার উপকরণ' };

  const count = build.count ?? 0;
  // The deck title already carries its size ("Flashcards (9 cards)"), so the
  // count is not repeated under it.
  const titleHasCount = build.title ? String(build.title).includes(String(count)) : false;

  const detail = build.failed
    ? build.reason
    : build.type === 'flashcards'
      ? titleHasCount
        ? bn
          ? 'আপনার নিজের উপকরণ থেকে'
          : 'From your own material'
        : bn
          ? `${count}টি কার্ড`
          : `${count} card${count === 1 ? '' : 's'}`
      : build.type === 'summary'
        ? bn
          ? `${build.count ?? 0}টি অংশ থেকে`
          : `From ${build.count ?? 0} passages`
        : build.kind
          ? String(build.kind).replace(/-/g, ' ')
          : null;

  return (
    <div className={`build-result${build.failed ? ' build-result--failed' : ''}`}>
      <span className="build-result__icon" aria-hidden="true">
        <Icon name={meta.icon} size={18} />
      </span>
      <div className="build-result__main">
        <p className="build-result__eyebrow">{bn ? meta.bn : meta.en}</p>
        <p className="build-result__title">{build.title ?? (bn ? 'তৈরি হয়েছে' : 'Ready')}</p>
        {detail ? <p className="build-result__meta">{detail}</p> : null}
      </div>
      {build.href ? (
        <a className="build-result__link" href={build.href}>
          <span>{build.label ?? (bn ? 'খুলুন' : 'Open')}</span>
          <Icon name="arrowRight" size={14} />
        </a>
      ) : null}
    </div>
  );
}

export default BuildResult;

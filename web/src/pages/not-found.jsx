/** 404 — an unknown route inside the app. */
import { Icon } from '../components/Icons.jsx';
import { NAV, navBlurb, navTitle } from '../components/AppShell.jsx';
import { Card } from '../components/ui.jsx';
import { useApp } from '../store/AppContext.jsx';

export default function NotFoundPage({ route }) {
  const { language } = useApp();
  const bn = language === 'bn';
  return (
    <div className="page">
      <Card>
        <div className="ls-empty">
          <span className="ls-empty__icon">
            <Icon name="compass" size={24} />
          </span>
          <h2 className="ls-empty__title">
            {bn ? 'এই ঠিকানায় কিছু নেই' : 'There is nothing at that address'}
          </h2>
          <p className="ls-empty__desc">
            {bn ? (
              <>
                <code className="md-code">#{route?.path ?? '/'}</code> LearnSphere AI-এর কোনো পর্দা নয়। নিচের তালিকা
                থেকে একটি বেছে নিন।
              </>
            ) : (
              <>
                <code className="md-code">#{route?.path ?? '/'}</code> is not a screen in LearnSphere AI. Pick one
                from the list below.
              </>
            )}
          </p>
        </div>

        <ul className="row-list">
          {NAV.map((entry) => (
            <li key={entry.to} className="row-list__item">
              <span className="row-list__icon">
                <Icon name={entry.icon} size={17} />
              </span>
              <div className="row-list__main">
                <a className="row-list__title ls-link" href={`#${entry.to}`}>
                  {navTitle(entry, language)}
                </a>
                <span className="row-list__meta">{navBlurb(entry, language)}</span>
              </div>
              <Icon name="chevronRight" size={16} />
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

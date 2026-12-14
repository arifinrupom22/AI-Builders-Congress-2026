/**
 * The one empty screen used by the feature pages.
 *
 * Every page that has nothing to show yet gets the same frame — the page's own
 * accent glow, its own illustration, one primary action and one quiet second
 * action — so the app reads as one product instead of nine separate screens.
 * The copy stays with the page, because only the page knows what it can build
 * and what it will refuse to build.
 *
 * Decorative parts are hidden from assistive technology; the heading, the
 * paragraph, the actions and the feature list carry the meaning.
 */
import { Icon } from './Icons.jsx';

function Action({ action, primary }) {
  const icon = action.icon ? <Icon name={action.icon} size={17} /> : null;
  const className = primary ? 'empty-cta empty-cta--primary' : 'empty-cta empty-cta--ghost';
  if (action.href) {
    return (
      <a className={className} href={action.href} onClick={action.onClick}>
        {icon}
        <span>{action.label}</span>
      </a>
    );
  }
  return (
    <button type="button" className={className} onClick={action.onClick}>
      {icon}
      <span>{action.label}</span>
    </button>
  );
}

export default function PageEmptyState({
  accent,
  illustration,
  pills = [],
  title,
  subtitle,
  primary,
  secondary,
  badges = [],
  sectionHeading,
  features = [],
  aside = null,
  pillPlacements = null,
}) {
  // A bright accent (amber, mint) needs dark text on top of it; a deep one
  // (violet, indigo) needs light text. Pick the readable one instead of always
  // painting white and hoping it holds up.
  const [r, g, b] = accent.split(',').map((part) => Number(part) || 0);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

  return (
    <section
      className="empty-hero"
      style={{ '--empty-rgb': accent, '--empty-ink': luminance > 0.62 ? '#0b0f19' : '#ffffff' }}
    >
      <div className="empty-hero__mesh" aria-hidden="true" />

      <div className="empty-hero__hero">
        {aside ? <div className="empty-hero__aside empty-hero__aside--left">{aside.left}</div> : null}

        <div className="empty-hero__center">
          <div className={`empty-hero__stage${pillPlacements ? ' empty-hero__stage--free' : ''}`}>
            <span className="empty-hero__halo" aria-hidden="true" />
            <span className="empty-hero__art">{illustration}</span>
            {/* Default: labels sit in the side gutters, never on the drawing.
                A page that knows where its own points are can pass exact
                placements instead, so a label sits next to its point. */}
            {pills.slice(0, 4).map((pill, index) => {
              const spot = pillPlacements?.[index];
              return (
                <span
                  key={pill}
                  className={`empty-pill empty-pill--${index + 1}`}
                  style={
                    spot
                      ? { top: spot.top, left: spot.left ?? 'auto', right: spot.right ?? 'auto', bottom: 'auto' }
                      : undefined
                  }
                >
                  {pill}
                </span>
              );
            })}
          </div>

          <h2 className="empty-hero__title">{title}</h2>
          <p className="empty-hero__sub">{subtitle}</p>

          <div className="empty-hero__actions">
            <Action action={primary} primary />
            {secondary ? <Action action={secondary} /> : null}
          </div>

          {badges.length > 0 ? (
            <ul className="empty-hero__badges">
              {badges.map((badge) => (
                <li key={badge} className="empty-badge">
                  <Icon name="check" size={12} />
                  <span>{badge}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        {aside ? <div className="empty-hero__aside empty-hero__aside--right">{aside.right}</div> : null}
      </div>

      {features.length > 0 ? (
        <div className="empty-features">
          {sectionHeading ? <h3 className="empty-features__title">{sectionHeading}</h3> : null}
          <div className="empty-features__grid">
            {features.map((feature) => (
              <article className="empty-feature" key={feature.title}>
                <span className="empty-feature__icon" aria-hidden="true">
                  <Icon name={feature.icon} size={18} />
                </span>
                <div>
                  <h4 className="empty-feature__title">{feature.title}</h4>
                  <p className="empty-feature__body">{feature.description}</p>
                </div>
              </article>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  );
}

/**
 * The opening sequence.
 *
 * Replaces the old "LearnSphere AI + checking the API…" card. The wordmark
 * resolves out of blur while a constellation assembles around it, then the whole
 * layer lifts away and hands over to the app. It is deliberately not a theatre
 * curtain: nothing is hidden and pulled back, which would suit a ticket site,
 * not a study tool.
 *
 * Two rules make it safe to show on every visit:
 *   - it never blocks boot; the API request runs underneath it,
 *   - it stays readable while a free-tier server wakes, because the status line
 *     is the only thing that changes.
 */
import { Icon } from './Icons.jsx';

const WORDMARK = 'LearnSphere'.split('');
const SPARKS = [
  { x: 18, y: 30, r: 1.6, d: 0 },
  { x: 82, y: 22, r: 1.1, d: 0.9 },
  { x: 72, y: 78, r: 1.9, d: 1.8 },
  { x: 26, y: 70, r: 1.2, d: 2.6 },
  { x: 50, y: 14, r: 1.4, d: 3.2 },
];

export function BootIntro({ attempt = 0, retryLimit = 3, exiting = false }) {
  const waking = attempt > 0;

  return (
    <div
      className={`intro${exiting ? ' intro--leaving' : ''}`}
      data-state={waking ? 'waking' : 'loading'}
      // Once the app is visible the sequence is decoration only.
      aria-hidden={exiting ? 'true' : undefined}
    >
      <div className="intro__stage" aria-hidden="true">
        <span className="intro__glow" />
        <span className="intro__orbit intro__orbit--outer" />
        <span className="intro__orbit intro__orbit--inner" />
        <span className="intro__sweep" />
        {SPARKS.map((spark, index) => (
          <span
            key={index}
            className="intro__spark"
            style={{ left: `${spark.x}%`, top: `${spark.y}%`, '--r': `${spark.r}px`, '--d': `${spark.d}s` }}
          />
        ))}
      </div>

      <div className="intro__lockup">
        <span className="intro__mark" aria-hidden="true">
          <Icon name="compass" size={22} />
        </span>
        <h1 className="intro__word" aria-label="LearnSphere AI">
          <span className="intro__letters" aria-hidden="true">
            {WORDMARK.map((letter, index) => (
              <span key={`${letter}-${index}`} style={{ '--i': index }}>
                {letter}
              </span>
            ))}
          </span>
          <span className="intro__ai" aria-hidden="true" style={{ '--i': WORDMARK.length }}>
            AI
          </span>
        </h1>
        <p className="intro__tagline">Every answer, traced back to your own pages.</p>
      </div>

      <p className="intro__status" role="status" aria-live="polite">
        <span className="intro__status-text">
          {waking
            ? `Waking the study server · attempt ${attempt + 1}/${retryLimit + 1}`
            : 'Linking your library'}
        </span>
        <span className="intro__track" aria-hidden="true">
          <span className="intro__track-fill" />
        </span>
      </p>
    </div>
  );
}

export default BootIntro;

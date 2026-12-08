/**
 * One visual identity per section.
 *
 * Every navigation entry gets its own pair of hues and its own line motif, so
 * the background of My Materials looks like shelves while the AI Teacher looks
 * like a dialogue and Progress looks like bars. The hues are plain numbers and
 * the motif is a name; the colours are mixed in CSS (`hsl(var(--aura-h1) …)`),
 * which keeps the light and dark themes consistent and keeps the page's own
 * text at full contrast — the decoration is always blurred and behind it.
 */
export const SECTIONS = {
  '/dashboard': { key: 'overview', hue: 222, hue2: 268, motif: 'orbit' },
  '/materials': { key: 'materials', hue: 198, hue2: 168, motif: 'shelf' },
  '/summary': { key: 'summary', hue: 42, hue2: 18, motif: 'lines' },
  '/studio': { key: 'studio', hue: 276, hue2: 202, motif: 'nodes' },
  '/path': { key: 'path', hue: 152, hue2: 196, motif: 'route' },
  '/chat': { key: 'chat', hue: 212, hue2: 292, motif: 'waves' },
  '/quiz': { key: 'quiz', hue: 12, hue2: 340, motif: 'check' },
  '/flashcards': { key: 'flashcards', hue: 326, hue2: 268, motif: 'cards' },
  '/review': { key: 'review', hue: 34, hue2: 0, motif: 'clock' },
  '/progress': { key: 'progress', hue: 176, hue2: 208, motif: 'bars' },
  '/coach': { key: 'coach', hue: 258, hue2: 318, motif: 'compass' },
  '/plan': { key: 'plan', hue: 94, hue2: 158, motif: 'calendar' },
  '/dna': { key: 'dna', hue: 300, hue2: 226, motif: 'helix' },
  '/settings': { key: 'settings', hue: 214, hue2: 200, motif: 'gear' },
};

const FALLBACK = { key: 'overview', hue: 222, hue2: 268, motif: 'orbit' };

/** The identity for a route path, falling back to the overview. */
export function sectionFor(path) {
  if (!path) return FALLBACK;
  if (SECTIONS[path]) return SECTIONS[path];
  const match = Object.keys(SECTIONS)
    .filter((base) => base !== '/dashboard' && path.startsWith(base))
    .sort((a, b) => b.length - a.length)[0];
  return match ? SECTIONS[match] : FALLBACK;
}

export default sectionFor;

/**
 * Concept labels for quizzes, flashcards and the Adaptive Coach.
 *
 * A concept has to come from the material itself: a section heading recorded
 * with the passage, or a general label when the document has no headings. A file
 * name is never a concept - "বাংলা-নোট.pdf" says nothing about what the student
 * misunderstood, and an old record that stored one must not keep showing it.
 */

/** Shown when the material records no heading to name the concept. */
export const GENERAL_TOPIC = 'General concepts';

/** Extensions that prove a label is a file name rather than a topic. */
const FILE_NAME = /\.(pdf|txt|md|markdown|docx|docm|doc|rtf|odt)$/i;

/**
 * Characters that belong to a formula, a table row or extracted noise, never to
 * a section heading. A PDF whose heading detection picked up a line like
 * "= ১ িল টা র]" is recorded activity, but it is not a concept the learner can
 * act on, so it falls back to the general label instead.
 */
const NOT_A_HEADING = /[=+*/\\|<>{}~`^_$@]/;

/** At least this many letters, so a page number or a stray mark is not a name. */
const MIN_LETTERS = 2;

/** Is this label a file name? */
export function isFileNameLabel(label) {
  return FILE_NAME.test(String(label ?? '').trim());
}

/**
 * Does a cleaned label read as a section heading? Short, symbol-heavy and
 * number-only strings are extraction noise, not concepts.
 */
function isConceptHeading(cleaned) {
  if (!cleaned || cleaned.length > 90) return false;
  if (NOT_A_HEADING.test(cleaned)) return false;
  const letters = cleaned.match(/\p{L}/gu) ?? [];
  if (letters.length < MIN_LETTERS) return false;
  const visible = cleaned.replace(/\s+/g, '').length;
  if (visible === 0 || letters.length / visible < 0.6) return false;
  // A heading starts with a letter or a number; a stray bracket or bullet does not.
  return /^[\p{L}\p{N}]/u.test(cleaned);
}

/**
 * A concept label from a recorded heading: markdown hashes removed, spaces
 * collapsed, and the general label when there is no usable heading.
 *
 * @param {string|null|undefined} heading
 */
export function topicLabelFor(heading) {
  const cleaned = String(heading ?? '')
    .replace(/^#{1,6}\s*/, '')
    .replace(/^[\s*\-•]+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (isFileNameLabel(cleaned)) return GENERAL_TOPIC;
  if (!isConceptHeading(cleaned)) return GENERAL_TOPIC;
  return cleaned;
}

/**
 * Sanitise a concept label that was stored earlier. Old quizzes recorded the
 * document name as the topic, so a stored label is checked again on read.
 */
export function repairConceptLabel(label) {
  return topicLabelFor(label);
}

export default { GENERAL_TOPIC, topicLabelFor, isFileNameLabel, repairConceptLabel };

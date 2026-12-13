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

/** Is this label a file name? */
export function isFileNameLabel(label) {
  return FILE_NAME.test(String(label ?? '').trim());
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
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || cleaned.length > 90) return GENERAL_TOPIC;
  if (isFileNameLabel(cleaned)) return GENERAL_TOPIC;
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

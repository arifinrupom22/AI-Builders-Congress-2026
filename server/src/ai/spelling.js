/**
 * Spell a Bangla term the way the student's own material spells it.
 *
 * A model writes fluent Bangla but still drifts on a long technical word: the
 * notes say "সালোকসংশ্লেষণ" and the answer comes back as "সালোমসংশ্লেষণ". The
 * meaning is intact, but a student revising from the answer learns the wrong
 * spelling, and a term that does not match the notes is harder to search for.
 *
 * The rule is deliberately narrow: a Bangla word that does NOT appear in the
 * material is replaced only when exactly one material word differs from it by a
 * single substituted character - either the whole word, or the part before a
 * short case ending ("সালোমসংশ্লেষণকে" is the drifted stem plus "কে"). Nothing
 * else is touched: no reordering, no guessing between two candidates, and no
 * English or short words.
 */
const BANGLA_WORD_RE = /[\u0980-\u09FF]+/g;
const MIN_LENGTH = 8;

function differsByOneSubstitution(a, b) {
  if (a.length !== b.length) return false;
  let differences = 0;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] === b[index]) continue;
    differences += 1;
    if (differences > 1) return false;
  }
  return differences === 1;
}

/** Longest Bangla case ending a word can carry; the stem stays the same. */
const MAX_SUFFIX_LENGTH = 4;

/**
 * The material word that `word` is a misspelling of, if exactly one qualifies.
 * A case ending is allowed after the stem, because Bangla inflects the term.
 */
function spellingOf(word, vocabulary) {
  const matches = [];
  for (const candidate of vocabulary) {
    if (candidate.length > word.length) continue;
    const suffix = word.slice(candidate.length);
    if (suffix.length > MAX_SUFFIX_LENGTH) continue;
    const stem = word.slice(0, candidate.length);
    if (!differsByOneSubstitution(stem, candidate)) continue;
    matches.push(candidate);
    if (matches.length > 1) return null;
  }
  return matches[0] ?? null;
}

/**
 * @param {string} text the generated answer
 * @param {{heading?:string|null, text?:string}[]} passages the passages it was written from
 * @returns {string} the same text, with drifted Bangla terms restored
 */
export function restoreMaterialSpelling(text, passages) {
  const source = String(text ?? '');
  if (source.length === 0) return source;

  const vocabulary = new Set();
  for (const passage of passages ?? []) {
    const words = `${passage.heading ?? ''} ${passage.text ?? ''}`.match(BANGLA_WORD_RE);
    for (const word of words ?? []) {
      if (word.length >= MIN_LENGTH) vocabulary.add(word);
    }
  }
  if (vocabulary.size === 0) return source;

  const replacements = new Map();

  return source.replace(BANGLA_WORD_RE, (word) => {
    if (word.length < MIN_LENGTH || vocabulary.has(word)) return word;
    if (replacements.has(word)) return replacements.get(word);
    const found = spellingOf(word, vocabulary);
    const replacement = found ? `${found}${word.slice(found.length)}` : word;
    replacements.set(word, replacement);
    return replacement;
  });
}

export default restoreMaterialSpelling;

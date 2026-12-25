/**
 * Resolve follow-up questions that edit the previous question.
 *
 * "Difference between C and C++" followed by
 * "C++ baad diye Java er sathe compare koro" is not a question about "baad
 * diye"; it replaces C++ with Java. Retrieval and the model need the resolved
 * question ("Difference between C and Java") or they search for the
 * instruction words and lose the old subject.
 *
 * Only explicit edits are rewritten here. Ordinary new questions stay
 * untouched, and a short continuation like "aro bolo" is still handled by the
 * existing follow-up path.
 */

const TERM_EDGE = '\\p{L}\\p{N}_+#';

function squeeze(text) {
  return String(text ?? '').replace(/\s+/g, ' ').trim();
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanTerm(raw) {
  return squeeze(raw)
    .replace(/^["'“”‘’(\[]+/u, '')
    .replace(/[\s"'“”‘’)\],.;:!?।-]+$/u, '')
    .replace(/^(?:the|a|an)\s+/i, '')
    .trim();
}

/** Keep the new subject ("Java") and drop the instruction around it. */
function cleanNewTerm(raw) {
  let value = squeeze(raw).replace(/[?.!।]+$/u, '').trim();
  const cutters = [
    /[\s-]+(?:er|r)\s+(?:sathe|songe)\b[\s\S]*$/i,
    /\s*(?:এর|ওর|ের)\s*(?:সাথে|সঙ্গে)[\s\S]*$/u,
    /\s+(?:with|vs\.?|versus|against|compared\s+(?:to|with))\b[\s\S]*$/i,
    /\s+(?:and|ar|ebong)\s+(?:compare|tulona|explain|show|answer)\b[\s\S]*$/i,
    /\b(?:compare|comparison|tulona|tulon)\b[\s\S]*$/i,
    /\b(?:koro|kor|koren|please|bujhao|explain|answer|dao|deu|bolo|bolun)\b[\s\S]*$/i,
    /(?:তুলনা|করো|করুন|বলো|ব্যাখ্যা)[\s\S]*$/u,
  ];
  for (const cutter of cutters) value = value.replace(cutter, '').trim();
  return cleanTerm(value);
}

function replaceWholeTerm(previous, oldTerm, newTerm) {
  const source = `(?<![${TERM_EDGE}])${escapeRegExp(oldTerm)}(?![${TERM_EDGE}])`;
  if (!new RegExp(source, 'iu').test(previous)) return null;
  return previous.replace(new RegExp(source, 'giu'), (matched) => {
    // "C++" -> "java" reads as "Java" when the replaced term was capitalised.
    if (/^[A-Z]/.test(matched) && /^[a-z]/.test(newTerm)) {
      return newTerm[0].toUpperCase() + newTerm.slice(1);
    }
    return newTerm;
  });
}

/** Template for "difference between A and B" / "compare A with B" / "A vs B". */
function comparisonTemplate(previous) {
  let match = previous.match(/^(.+?\bbetween\s+)(.+?)(\s+and\s+)(.+?)(\s*[?.!]*)$/i);
  if (match) return (newTerm) => `${match[1]}${match[2]}${match[3]}${newTerm}${match[5]}`;
  match = previous.match(/^(.+?\bcompare\s+)(.+?)(\s+(?:with|and|to|against|vs\.?|versus)\s+)(.+?)(\s*[?.!]*)$/i);
  if (match && !/^the\s+/i.test(match[1])) {
    return (newTerm) => `${match[1]}${match[2]}${match[3]}${newTerm}${match[5]}`;
  }
  match = previous.match(/^(.+?)(\s+(?:vs\.?|versus)\s+)(.+?)(\s*[?.!]*)$/i);
  if (match) return (newTerm) => `${match[1]}${match[2]}${newTerm}${match[4]}`;
  match = previous.match(
    /^(.+?)(\s+(?:এবং|ও|আর)\s+)(.+?)(\s*(?:এর|ের|ওর)?\s*(?:মধ্যে\s+)?(?:পার্থক্য|তুলনা|তফাত)[\s\S]*)$/u,
  );
  if (match) return (newTerm) => `${match[1]}${match[2]}${newTerm}${match[4]}`;
  return null;
}

function subjectTemplate(previous) {
  let match = previous.match(/^(what|who)\s+(?:is|are|was|were)\s+(.+?)(\s*[?.!]*)$/i);
  if (match) return { kind: match[1].toLowerCase(), subject: cleanTerm(match[2]) };
  match = previous.match(/^(?:tell\s+me\s+about|explain|describe|define)\s+(.+?)(\s*[?.!]*)$/i);
  if (match) return { kind: 'explain', subject: cleanTerm(match[1]) };
  return null;
}

/**
 * @param {string} question current student message
 * @param {string} previousQuestion resolved previous student question
 * @returns {string|null} standalone question, or null when this is not an edit
 */
export function resolveFollowUp(question, previousQuestion) {
  const current = squeeze(question);
  const previous = squeeze(previousQuestion).slice(0, 400);
  if (!current || !previous) return null;
  // "OK, now..." and "please..." are politeness, not part of the edit.
  const phrase = current.replace(/^(?:(?:ok(?:ay)?|now|then|so|also|please)\b[,:]?\s*)+/i, '');

  // A pattern can match the words but not the previous question (for example
  // "What is Python instead of Java?"). Only return on a real rewrite, so a
  // failed attempt cannot stop a later pattern from working.
  const attempt = (oldRaw, newRaw) => {
    const oldTerm = cleanTerm(oldRaw);
    const newTerm = cleanNewTerm(newRaw);
    if (!oldTerm || !newTerm || oldTerm.toLowerCase() === newTerm.toLowerCase()) return null;
    return replaceWholeTerm(previous, oldTerm, newTerm);
  };

  // 1. Explicit "replace X with Y".
  let match = phrase.match(/^replace\s+(.+?)\s+(?:with|by)\s+(.+?)[?.!]*$/i);
  if (match) {
    const out = attempt(match[1], match[2]);
    if (out) return out;
  }

  // 2. "compare C with Java instead of C++" (new term after with/and/to).
  match = phrase.match(/^compare\s+.+?\s+(?:with|to|against|and)\s+(.+?)\s+instead\s+of\s+(.+?)[?.!]*$/i);
  if (match) {
    const out = attempt(match[2], match[1]);
    if (out) return out;
  }

  // 3. "use Java instead of C++" / "Java instead of C++".
  match = phrase.match(/^(.+?)\s+instead\s+of\s+(.+?)[?.!]*$/i);
  if (match) {
    const newRaw = match[1].replace(/^(?:use|take|pick|choose|explain|show)\s+/i, '');
    const asksOwnQuestion =
      /^(?:what|why|how|who|whom|whose|which|when|where|is|are|was|were|do|does|did|can|could|should|would|will)\b/i.test(
        newRaw,
      );
    if (!asksOwnQuestion) {
      const out = attempt(match[2], newRaw);
      if (out) return out;
    }
  }

  // 4. Banglish drop: "C++ baad diye Java...", "C++ bad kore Java",
  //    "C++ ke baad diye Java", "C++ chere Java".
  match = phrase.match(
    /^(.+?)\s+(?:ke\s+)?(?:baad|bad|bade|badhe|chhere|chere|na\s+diye|na\s+niye)(?:\s+(?:diye|kore|kre|koro))?\s*,?\s+(.+)$/i,
  );
  if (match) {
    const out = attempt(match[1], match[2]);
    if (out) return out;
  }

  // 5. Bangla drop: "C++ বাদ দিয়ে Java ...", "C++ ছাড়া Java".
  match = phrase.match(
    /^(.+?)\s*(?:কে\s*)?(?:বাদ\s+দিয়ে|বাদ\s+দিয়ে|বাদে|ছাড়া|ছাড়া|না\s+নিয়ে|না\s+নিয়ে)\s*,?\s*(.+)$/u,
  );
  if (match) {
    const out = attempt(match[1], match[2]);
    if (out) return out;
  }

  // 6. "C++ er bodle Java", "C++ এর বদলে Java".
  match = phrase.match(/^(.+?)\s+(?:er|r)\s+(?:bodle|bodol|jaygay|jaigay|jagay)\s+(.+)$/i);
  if (match) {
    const out = attempt(match[1], match[2]);
    if (out) return out;
  }
  match = phrase.match(/^(.+?)\s+এর\s+(?:বদলে|জায়গায়|জায়গায়)\s+(.+)$/u);
  if (match) {
    const out = attempt(match[1], match[2]);
    if (out) return out;
  }

  // 7. English drop: "drop C++ and use Java", "without C++, compare Java".
  match = phrase.match(
    /^(?:drop|remove|exclude|skip|forget)\s+(.+?)\s*,?\s*(?:and\s+)?(?:use|compare|take|show|explain|pick|choose)\s+(.+?)[?.!]*$/i,
  );
  if (match) {
    const out = attempt(match[1], match[2]);
    if (out) return out;
  }
  match = phrase.match(
    /^(?:without|except|excluding)\s+(.+?)\s*(?:,\s*|\s+)(?:compare|use|explain|show|take|pick|choose)\s+(.+?)[?.!]*$/i,
  );
  if (match) {
    const out = attempt(match[1], match[2]);
    if (out) return out;
  }
  match = phrase.match(/^(?:without|except|excluding)\s+(.+?)\s*,\s*(.+?)[?.!]*$/i);
  if (match) {
    const out = attempt(match[1], match[2]);
    if (out) return out;
  }
  match = phrase.match(
    /^(?:drop|remove|exclude|skip|forget)\s+(.+?)\s+(?:and\s+|,\s*)?(.+?)[?.!]*$/i,
  );
  if (match) {
    const out = attempt(match[1], match[2]);
    if (out) return out;
  }

  // 8. "compare it with Java", "Java er sathe compare koro",
  //    "Java এর সাথে তুলনা করো".
  const compareWith = () => {
    let newRaw = null;
    let m;
    if ((m = phrase.match(/^compare\s+(?:it|this|that|them|the two|both)?\s*(?:with|to|against)\s+(.+?)[?.!]*$/i))) {
      newRaw = m[1];
    } else if ((m = phrase.match(/^(.+?)[\s-]+(?:er|r)\s+sathe\s+(?:compare|tulona|tulon)\b[\s\S]*$/i))) {
      newRaw = m[1];
    } else if ((m = phrase.match(/^(?:compare|tulona|tulon)\s+(?:koro\s+)?(.+?)[\s-]+(?:er|r)\s+sathe\b[\s\S]*$/i))) {
      newRaw = m[1];
    } else if ((m = phrase.match(/^(.+?)\s*(?:এর|ওর|ের)\s*(?:সাথে|সঙ্গে)\s*(?:তুলনা|তুলনামূলক)[\s\S]*$/u))) {
      newRaw = m[1];
    } else if ((m = phrase.match(/^তুলনা\s*(?:করো|করুন)?\s+(.+?)\s+(?:এর|ওর|ের)\s*(?:সাথে|সঙ্গে)[\s\S]*$/u))) {
      newRaw = m[1];
    }
    if (!newRaw) return null;
    const newTerm = cleanNewTerm(newRaw);
    if (!newTerm || /^(?:it|this|that|them|these|those)$/i.test(newTerm)) return null;
    const comparison = comparisonTemplate(previous);
    if (comparison) return comparison(newTerm);
    const subject = subjectTemplate(previous);
    if (subject?.subject) return `Compare ${subject.subject} with ${newTerm}`;
    return null;
  };
  const compared = compareWith();
  if (compared) return compared;

  // 9. "what about Java?" / "how about Java?" after a question.
  match = phrase.match(/^(?:and\s+)?(?:what|how)\s+about\s+(.+?)[?.!]*$/i);
  if (match) {
    const newTerm = cleanNewTerm(match[1]);
    if (newTerm) {
      const comparison = comparisonTemplate(previous);
      if (comparison) return comparison(newTerm);
      const subject = subjectTemplate(previous);
      if (subject?.subject) {
        if (subject.kind === 'who') return `Who is ${newTerm}?`;
        if (subject.kind === 'what') return `What is ${newTerm}?`;
        return `Explain ${newTerm}`;
      }
    }
  }

  return null;
}

export default resolveFollowUp;

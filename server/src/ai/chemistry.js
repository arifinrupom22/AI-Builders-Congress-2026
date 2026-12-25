/**
 * Lightweight checks for simple chemical balancing questions.
 *
 * A model can write a confident equation that is not balanced at all (for
 * example 2 Fe + 3 O2 -> Fe2O3, which has 6 O on the left and 3 O on the
 * right). This module reads the final equation from an answer, counts the
 * atoms from each formula, and reports a mismatch so the teacher can ask the
 * model to fix it once.
 */

const ARROW_PATTERN = '(?:->|→|⟶|=>|⇒|⇌|=)';
const FORMULA_PATTERN = '(?:\\([A-Za-z0-9]+\\)\\d*|[A-Z][a-z]?\\d*)+';
const STATE_PATTERN = '(?:\\s*\\((?:s|l|g|aq|solid|liquid|gas|aqueous)\\))?';
const TERM_PATTERN = `(?:\\d+\\s*)?${FORMULA_PATTERN}${STATE_PATTERN}`;
const EQUATION_RE = new RegExp(
  `(${TERM_PATTERN}(?:\\s*\\+\\s*${TERM_PATTERN})*)\\s*${ARROW_PATTERN}\\s*(${TERM_PATTERN}(?:\\s*\\+\\s*${TERM_PATTERN})*)`,
  'g',
);

const SUBSCRIPTS = {
  '₀': '0', '₁': '1', '₂': '2', '₃': '3', '₄': '4',
  '₅': '5', '₆': '6', '₇': '7', '₈': '8', '₉': '9',
};

function normaliseSubscripts(value) {
  return [...String(value ?? '')].map((char) => SUBSCRIPTS[char] ?? char).join('');
}

/** Does the student ask to balance a chemical equation? */
export function isChemistryBalanceQuestion(question) {
  const text = String(question ?? '');
  const arrow = /(?:->|→|⟶|=>|⇒|⇌)/.test(text);
  const equationMark = arrow || /=/.test(text);
  if (!equationMark) return false;
  const asksBalance =
    /\bbalance\s+(?:the\s+)?(?:following\s+)?(?:chemical\s+)?(?:equation|reaction)\b/i.test(text) ||
    (arrow && /^\s*balance\b/i.test(text)) ||
    /^\s*balance\s*[:-]/i.test(text) ||
    /(?:রাসায়নিক\s+)?সমীকরণ[\s\S]{0,30}(?:সমতা|সাম্য|ভারসাম্য)/.test(text) ||
    /(?:সমতা|সাম্য|ভারসাম্য)[\s\S]{0,30}সমীকরণ/.test(text);
  if (!asksBalance) return false;
  // "Balance the chemical equation" is explicit. Otherwise the question must
  // actually contain a chemical equation: "Balance the equation 2x + 3 = 7" is
  // algebra, not chemistry.
  if (/\b(?:chemical|chemistry)\s+(?:equation|reaction)\b|রাসায়নিক\s*(?:সমীকরণ|বিক্রিয়া)/i.test(text)) {
    return true;
  }
  return findChemicalEquations(text).length > 0;
}

function parseFormula(formula) {
  let index = 0;

  function parseGroup(endChar) {
    const counts = {};
    while (index < formula.length) {
      const char = formula[index];
      if (char === ')') {
        return endChar === ')' ? counts : null;
      }
      if (char === '(') {
        index += 1;
        const inner = parseGroup(')');
        if (!inner || formula[index] !== ')') return null;
        index += 1;
        let digits = '';
        while (index < formula.length && /\d/.test(formula[index])) digits += formula[index++];
        const multiplier = digits ? Number(digits) : 1;
        for (const [element, count] of Object.entries(inner)) {
          counts[element] = (counts[element] ?? 0) + count * multiplier;
        }
        continue;
      }
      const match = /^([A-Z][a-z]?)(\d*)/.exec(formula.slice(index));
      if (!match) return null;
      index += match[0].length;
      const multiplier = match[2] ? Number(match[2]) : 1;
      counts[match[1]] = (counts[match[1]] ?? 0) + multiplier;
    }
    return endChar ? null : counts;
  }

  const result = parseGroup(null);
  if (!result || Object.keys(result).length === 0) return null;
  return result;
}

const TRAILING_STATE = /\s*\((?:s|l|g|aq|solid|liquid|gas|aqueous)\)\s*$/i;
const SIMPLE_FORMULA = /^(?:\([A-Za-z0-9]+\)\d*|[A-Z][a-z]?\d*)+$/;

function countSide(side) {
  const counts = {};
  const terms = String(side ?? '').split(/\s*\+\s*/);
  if (terms.length === 0) return null;
  for (const raw of terms) {
    const term = raw.trim().replace(TRAILING_STATE, '').trim();
    const match = /^(\d+)?\s*(.+)$/.exec(term);
    if (!match) return null;
    const coefficient = match[1] ? Number(match[1]) : 1;
    if (!Number.isFinite(coefficient) || coefficient <= 0) return null;
    const formula = match[2].replace(/\s+/g, '');
    if (!SIMPLE_FORMULA.test(formula)) return null;
    const atoms = parseFormula(formula);
    if (!atoms) return null;
    for (const [element, count] of Object.entries(atoms)) {
      counts[element] = (counts[element] ?? 0) + count * coefficient;
    }
  }
  return Object.keys(counts).length > 0 ? counts : null;
}

/** Every arrow equation found in the answer, in order. */
export function findChemicalEquations(answer) {
  const equations = [];
  for (const rawLine of String(answer ?? '').split(/\r?\n/)) {
    const line = normaliseSubscripts(rawLine)
      .replace(/\*\*|__|[*`_$]/g, '')
      .replace(/[✓✔]/g, '');
    EQUATION_RE.lastIndex = 0;
    let match;
    while ((match = EQUATION_RE.exec(line)) !== null) {
      // "left side has 2 Fe + 3 O2 → Fe atoms" is an explanation arrow, not an
      // equation. A real equation has the same elements on both sides.
      const leftAtoms = countSide(match[1]);
      const rightAtoms = countSide(match[2]);
      if (!leftAtoms || !rightAtoms) continue;
      const leftElements = Object.keys(leftAtoms).sort().join(',');
      const rightElements = Object.keys(rightAtoms).sort().join(',');
      if (leftElements !== rightElements) continue;
      equations.push({
        equation: `${match[1].replace(/\s+/g, ' ').trim()} → ${match[2].replace(/\s+/g, ' ').trim()}`,
        leftSide: match[1],
        rightSide: match[2],
      });
    }
  }
  return equations;
}

export function formatAtomCounts(counts) {
  return Object.keys(counts ?? {})
    .sort()
    .map((element) => `${element}=${counts[element]}`)
    .join(', ');
}

/**
 * Check the final (last) equation in an answer.
 * @returns {{status:'balanced'|'unbalanced'|'unreadable', equation?:string, left?:Record<string,number>, right?:Record<string,number>, unbalanced?:string[]}}
 */
export function checkChemicalBalance(answer) {
  const equations = findChemicalEquations(answer);
  if (equations.length === 0) return { status: 'unreadable' };
  const last = equations.at(-1);
  const left = countSide(last.leftSide);
  const right = countSide(last.rightSide);
  if (!left || !right) return { status: 'unreadable', equation: last.equation };
  const elements = [...new Set([...Object.keys(left), ...Object.keys(right)])].sort();
  const unbalanced = elements.filter((element) => (left[element] ?? 0) !== (right[element] ?? 0));
  return {
    status: unbalanced.length > 0 ? 'unbalanced' : 'balanced',
    equation: last.equation,
    left,
    right,
    unbalanced,
  };
}

export default checkChemicalBalance;

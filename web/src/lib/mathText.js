/**
 * Make maths readable while an answer is still being written.
 *
 * The server tidies a finished answer, but the live draft arrives straight from
 * the model, so a student watching it appear sees raw `\(x^2\)` and `\times`
 * for a second or two. This mirrors the server's plain-text maths rules in the
 * browser so the draft already looks like the final answer.
 *
 * It only touches text that actually contains a backslash or a dollar sign, so
 * ordinary prose and citations are never rewritten.
 */

const SUPERSCRIPT = {
  0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹',
  n: 'ⁿ', i: 'ⁱ', '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾',
};
const SUBSCRIPT = {
  0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉',
  n: 'ₙ', i: 'ᵢ', '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
};

function mapChars(text, table) {
  let out = '';
  for (const ch of text) {
    if (ch === ' ') {
      out += ' ';
      continue;
    }
    if (!(ch in table)) return null;
    out += table[ch];
  }
  return out;
}

function cleanChunk(chunk) {
  let out = chunk;
  out = out.replace(/\\sqrt\s*\{([^{}]*)\}/g, '√($1)');
  out = out.replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)');
  const symbols = [
    [/\\times/g, '×'],
    [/\\cdot/g, '·'],
    [/\\div/g, '÷'],
    [/\\pm/g, '±'],
    [/\\mp/g, '∓'],
    [/\\degree/g, '°'],
    [/\^\{?\\circ\}?/g, '°'],
    [/\\angle/g, '∠'],
    [/\\infty/g, '∞'],
    [/\\approx/g, '≈'],
    [/\\neq|\\ne(?![a-zA-Z])/g, '≠'],
    [/\\leq|\\le(?![a-zA-Z])/g, '≤'],
    [/\\geq|\\ge(?![a-zA-Z])/g, '≥'],
    [/\\Rightarrow|\\implies/g, '⇒'],
    [/\\rightarrow|\\to(?![a-zA-Z])/g, '→'],
    [/\\leftarrow/g, '←'],
    [/\\pi(?![a-zA-Z])/g, 'π'],
    [/\\alpha(?![a-zA-Z])/g, 'α'],
    [/\\beta(?![a-zA-Z])/g, 'β'],
    [/\\gamma(?![a-zA-Z])/g, 'γ'],
    [/\\theta(?![a-zA-Z])/g, 'θ'],
    [/\\lambda(?![a-zA-Z])/g, 'λ'],
    [/\\mu(?![a-zA-Z])/g, 'μ'],
    [/\\Delta/g, 'Δ'],
    [/\\delta/g, 'δ'],
    [/\\Sigma/g, 'Σ'],
    [/\\sum/g, '∑'],
    [/\\int/g, '∫'],
    [/\\log(?![a-zA-Z])/g, 'log'],
    [/\\ln(?![a-zA-Z])/g, 'ln'],
    [/\\sin(?![a-zA-Z])/g, 'sin'],
    [/\\cos(?![a-zA-Z])/g, 'cos'],
    [/\\tan(?![a-zA-Z])/g, 'tan'],
    [/\\(?:quad|qquad)/g, '  '],
    [/\\text\s*\{([^{}]*)\}/g, '$1'],
    [/\\mathrm\s*\{([^{}]*)\}/g, '$1'],
  ];
  for (const [pattern, replacement] of symbols) out = out.replace(pattern, replacement);
  out = out.replace(/\\[;,!: ]/g, ' ');
  out = out.replace(/\^\{([^{}]*)\}/g, (match, body) => mapChars(body, SUPERSCRIPT) ?? match);
  out = out.replace(/_\{([^{}]*)\}/g, (match, body) => mapChars(body, SUBSCRIPT) ?? match);
  out = out.replace(/\^([0-9n+-]+)/g, (match, body) => mapChars(body, SUPERSCRIPT) ?? match);
  out = out.replace(/_([0-9]+)/g, (match, body) => mapChars(body, SUBSCRIPT) ?? match);
  return out;
}

export function previewMath(text) {
  const value = String(text ?? '');
  // Bare powers (A^2) are worth tidying too, but ordinary prose rarely has one,
  // so the work stays limited to text that already looks like maths.
  if (!value || (!value.includes('\\') && !value.includes('$') && !/[\w)\]]\^[\d{(]/.test(value))) return value;
  return value
    .split(/(```[\s\S]*?```|`[^`\n]+`)/)
    .map((part, index) => {
      if (index % 2 === 1) return part;
      let out = part;
      out = out.replace(/\\\[([\s\S]*?)\\\]/g, '\n$1\n');
      out = out.replace(/\\\(([\s\S]*?)\\\)/g, '$1');
      out = out.replace(/\$\$([\s\S]*?)\$\$/g, '\n$1\n');
      out = out.replace(/\$([^$\n]+)\$/g, '$1');
      return cleanChunk(out);
    })
    .join('');
}

export default previewMath;

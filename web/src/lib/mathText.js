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
  // Models insert narrow and wide Unicode spaces around maths; use a normal
  // space so words and numbers do not stick together.
  out = out.replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, ' ');
  // LaTeX sizing and display commands are markup, not content.
  out = out.replace(/\\(?:left|right)\./g, '');
  out = out.replace(/\\(?:left|right)(?![a-zA-Z])/g, '');
  out = out.replace(/\\(?:displaystyle|textstyle|scriptstyle|scriptscriptstyle)\b/g, '');
  out = out.replace(/\\(?:big|Big|bigg|Bigg)[lrm]?\b/g, '');
  out = out.replace(/\\(?:begin|end)\s*\{[^{}]*\}/g, '');
  // LaTeX line breaks, with optional spacing such as \\[2mm], are line breaks.
  out = out.replace(/[\\]{2,}\*?(?:\[[^\]]*\])?/g, '\n');
  // Degree signs before the script pass, so 90^{\circ} is not read as a power.
  out = out.replace(/\^\{?\\circ\}?/g, '°');
  // Exponents and subscripts first, so fractions with x^{2} stay simple.
  out = out.replace(/\^\{([^{}]*)\}/g, (match, body) => mapChars(body, SUPERSCRIPT) ?? `^(${body})`);
  out = out.replace(/_\{([^{}]*)\}/g, (match, body) => mapChars(body, SUBSCRIPT) ?? `_(${body})`);
  // One exponent token: an optional sign only at the start, then digits or n.
  // x^2-5x is x\u00b2 - 5x, not x^(2-5).
  out = out.replace(/\^([+-]?[0-9n]+)/g, (match, body) => mapChars(body, SUPERSCRIPT) ?? match);
  out = out.replace(/_([0-9]+)/g, (match, body) => mapChars(body, SUBSCRIPT) ?? match);
  // Unwrap formatting commands and convert fractions/roots inside-out so
  // nested groups (\frac{\frac{1}{2}}{3}) stay readable.
  const wrapper =
    /\\(?:text|textrm|textbf|textit|mathrm|mathbf|mathit|mathsf|mathtt|mathcal|mathbb|operatorname|boxed)\s*\{([^{}]*)\}/g;
  for (let pass = 0; pass < 6; pass += 1) {
    const next = out
      .replace(wrapper, '$1')
      .replace(/\\sqrt\s*\{([^{}]*)\}/g, '√($1)')
      .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '($1)/($2)');
    if (next === out) break;
    out = next;
  }
  const symbols = [
    [/\\times/g, '×'],
    [/\\cdot/g, '·'],
    [/\\div/g, '÷'],
    [/\\pm/g, '±'],
    [/\\mp/g, '∓'],
    [/\\degree/g, '°'],
    [/\\angle/g, '∠'],
    [/\\infty/g, '∞'],
    [/\\approx/g, '≈'],
    [/\\neq|\\ne(?![a-zA-Z])/g, '≠'],
    [/\\leq|\\le(?![a-zA-Z])/g, '≤'],
    [/\\geq|\\ge(?![a-zA-Z])/g, '≥'],
    [/\\Rightarrow|\\implies/g, '⇒'],
    [/\\Leftrightarrow/g, '⇔'],
    [/\\Leftarrow/g, '⇐'],
    [/\\leftrightarrow/g, '↔'],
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
    [/\\prod/g, '∏'],
    [/\\int/g, '∫'],
    [/\\partial/g, '∂'],
    [/\\nabla/g, '∇'],
    [/\\equiv/g, '≡'],
    [/\\propto/g, '∝'],
    [/\\perp/g, '⊥'],
    [/\\parallel/g, '∥'],
    [/\\notin/g, '∉'],
    [/\\in(?![a-zA-Z])/g, '∈'],
    [/\\subseteq/g, '⊆'],
    [/\\subset(?![a-zA-Z])/g, '⊂'],
    [/\\cup/g, '∪'],
    [/\\cap/g, '∩'],
    [/\\forall/g, '∀'],
    [/\\exists/g, '∃'],
    [/\\emptyset/g, '∅'],
    [/\\therefore/g, '∴'],
    [/\\because/g, '∵'],
    [/\\lim(?![a-zA-Z])/g, 'lim'],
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
  // Unknown formatting wrappers such as \underline{x} keep their content.
  for (let pass = 0; pass < 3; pass += 1) {
    const next = out.replace(/\\[a-zA-Z]+\s*\{([^{}]*)\}/g, '$1');
    if (next === out) break;
    out = next;
  }
  out = out.replace(/\\[;,!: ]/g, ' ');
  // Any command left over is LaTeX markup, not readable text.
  out = out.replace(/\\(?:[a-zA-Z]+|[,;:! ])/g, '');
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

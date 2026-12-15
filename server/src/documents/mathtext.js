/**
 * Keep a formula on one line when its PDF stores powers and indices separately.
 *
 * pdfjs reports text in the order the page draws it, and a superscript is drawn
 * as its own run with a smaller font and a raised baseline. Grouping purely by
 * baseline then put "E = mc" on one line and "2" on the next, so an equation
 * arrived as two unrelated lines. This module reattaches such a run to the line
 * it belongs to, as Unicode superscript/subscript characters:
 *
 *   E = mc  +  2 (raised, smaller)   ->  E = mc\u00b2
 *   H  +  2 (lowered, smaller) + O   ->  H\u2082O
 *
 * When a character has no Unicode form (most letters), the run is written as
 * ^(...) or _(...). That is explicit, so a reader can see it is a power or an
 * index instead of a stray character glued to a word.
 */

/** Digits, common letters and signs with a real Unicode superscript form. */
const SUPERSCRIPT = {
  0: '\u2070', 1: '\u00b9', 2: '\u00b2', 3: '\u00b3', 4: '\u2074',
  5: '\u2075', 6: '\u2076', 7: '\u2077', 8: '\u2078', 9: '\u2079',
  '+': '\u207a', '-': '\u207b', '=': '\u207c', '(': '\u207d', ')': '\u207e',
  n: '\u207f', i: '\u2071',
};

/** Digits and a few letters with a real Unicode subscript form. */
const SUBSCRIPT = {
  0: '\u2080', 1: '\u2081', 2: '\u2082', 3: '\u2083', 4: '\u2084',
  5: '\u2085', 6: '\u2086', 7: '\u2087', 8: '\u2088', 9: '\u2089',
  '+': '\u208a', '-': '\u208b', '=': '\u208c', '(': '\u208d', ')': '\u208e',
  n: '\u2099', i: '\u1d62', j: '\u2c7c', x: '\u2093',
};

/**
 * A raised or lowered run written so it reads as a power or an index.
 * @param {string} text
 * @param {'super'|'sub'} kind
 */
export function scriptRun(text, kind) {
  const value = String(text ?? '').trim();
  if (!value) return '';
  const table = kind === 'super' ? SUPERSCRIPT : SUBSCRIPT;
  const characters = [...value];
  if (characters.every((character) => table[character])) {
    return characters.map((character) => table[character]).join('');
  }
  // No Unicode form for every character: say plainly what it is.
  return kind === 'super' ? `^(${value})` : `_(${value})`;
}

/** Horizontal extent of a line, from its parts. */
function extent(parts) {
  let start = Infinity;
  let end = -Infinity;
  for (const part of parts) {
    start = Math.min(start, part.x);
    end = Math.max(end, part.x + (Number(part.width) || 0));
  }
  return { start, end };
}

/**
 * Reattach small, raised or lowered runs to the line they annotate.
 *
 * A run is merged only when it is clearly smaller than the line, clearly above
 * or below it, and horizontally close to it. Anything else (a footnote, a page
 * number, a caption) stays on its own line, because merging it would put words
 * where the page did not.
 *
 * @param {{y:number, size:number, parts:{x:number,width:number,size:number,str:string}[]}[]} lines
 *   lines sorted from the top of the page downwards
 * @returns {typeof lines}
 */
/**
 * Split a line's parts into x-connected clusters.
 *
 * Two powers on one baseline (A² ... B²) are drawn at the same y but far
 * apart. Grouping them as one run merged both exponents into the first formula,
 * so each cluster is matched to the line above or below it on its own.
 */
function clusters(parts, size) {
  const sorted = [...parts].sort((a, b) => a.x - b.x);
  const gapLimit = Math.max(2, (Number(size) || 0) * 0.8);
  const groups = [];
  for (const part of sorted) {
    const current = groups.at(-1);
    if (!current) {
      groups.push([part]);
      continue;
    }
    const previous = current.at(-1);
    const gap = part.x - (previous.x + (Number(previous.width) || 0));
    if (gap > gapLimit) groups.push([part]);
    else current.push(part);
  }
  return groups;
}

export function mergeScriptRuns(lines) {
  if (!Array.isArray(lines) || lines.length < 2) return Array.isArray(lines) ? lines : [];
  const list = lines.map((line) => ({ ...line, parts: [...(line.parts ?? [])] }));

  for (let index = 0; index < list.length; index += 1) {
    const run = list[index];
    if (!run.parts?.length) continue;
    const runSize = Number(run.size) || 0;

    for (const cluster of clusters(run.parts, runSize)) {
      const trimmed = cluster.map((part) => part.str).join('').trim();
      // A single symbol or short token is a power; a sentence is never one.
      if (!trimmed || trimmed.length > 6) continue;
      // pdfjs pads the run with synthetic spaces; they are not part of the
      // exponent, and counting them moved its end onto the next character.
      const visible = cluster.filter((part) => part.str.trim() !== '');
      if (visible.length === 0) continue;
      const runExtent = extent(visible);

      let best = null;
      for (let other = 0; other < list.length; other += 1) {
        if (other === index) continue;
        const parent = list[other];
        const parentSize = Number(parent.size) || 0;
        if (!parent.parts?.length || parentSize <= 0) continue;
        // The run must be visibly smaller than the line it belongs to.
        if (runSize > 0 && runSize > parentSize * 0.85) continue;
        if (parentSize < 6) continue;
        // Superscript sits above (larger y in PDF space); subscript below.
        const gap = Number(run.y) - Number(parent.y);
        const distance = Math.abs(gap);
        if (distance > parentSize * 0.9) continue;
        if (distance < 0.5) continue;
        const kind = gap > 0 ? 'super' : 'sub';
        const parentExtent = extent(parent.parts);
        const nearX =
          runExtent.start >= parentExtent.start - parentSize * 2 &&
          runExtent.start <= parentExtent.end + parentSize * 2;
        if (!nearX) continue;
        if (!best || distance < best.distance) best = { parent: other, kind, distance };
      }

      if (!best) continue;
      const script = scriptRun(trimmed, best.kind);
      if (!script) continue;

      // The part is attached in x order, so it lands at the right place in the
      // line instead of being appended at the end of it.
      const attach = {
        x: runExtent.start,
        // The real width of the run, so the next letter's gap is measured from
        // where the exponent actually ends.
        width: Math.max(0, runExtent.end - runExtent.start),
        size: runSize,
        str: script,
        script: best.kind,
      };
      const target = list[best.parent];
      const parentSize = Number(target.size) || 0;
      // pdfjs inserts a synthetic space where the exponent begins. The exponent
      // is glued to its word, so that space is dropped with the run.
      target.parts = [
        ...target.parts.filter(
          (part) =>
            !(
              part.str.trim() === '' &&
              Math.abs(part.x + (Number(part.width) || 0) - runExtent.start) <= parentSize * 0.6
            ),
        ),
        attach,
      ].sort((a, b) => a.x - b.x);

      // Only this cluster leaves the original line; another power on the same
      // baseline is matched separately.
      run.parts = run.parts.filter((part) => !cluster.includes(part));
    }
  }

  return list.filter((line) => line.parts?.length > 0);
}

export default mergeScriptRuns;

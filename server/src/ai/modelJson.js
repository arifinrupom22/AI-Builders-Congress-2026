/**
 * Tolerant JSON extraction for model output.
 *
 * Every structured feature (quiz, flashcards, summary, learning path, studio)
 * asks the model for "ONLY a JSON object". Models rarely obey exactly, and the
 * failure is always one of these three:
 *
 *   1. The object sits inside prose, or inside a ```json fence.
 *   2. The object stops early because the provider hit its output cap, so the
 *      closing quotes and brackets are missing.
 *   3. A trailing comma is left before a closing bracket.
 *
 * This module handles all three, in that order, and returns null instead of
 * guessing when the text holds no object at all. It never invents fields: a
 * repaired payload is only accepted when it still parses as JSON, and the
 * caller's own schema check and citation check run afterwards as usual.
 */

/** First `{` or `[` in the text, whichever comes first. */
function firstStart(text, from = 0) {
  for (let i = from; i < text.length; i += 1) {
    if (text[i] === '{' || text[i] === '[') return i;
  }
  return -1;
}

/**
 * Walk the text from `start`, tracking strings and nesting.
 *
 * A complete object is returned exactly as written. A truncated one is closed
 * at the point it stopped, which turns a cut-off response into a smaller but
 * valid object instead of throwing the whole answer away.
 */
function scan(text, start) {
  let inString = false;
  let escaped = false;
  const open = [];

  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') {
      open.push('}');
      continue;
    }
    if (ch === '[') {
      open.push(']');
      continue;
    }
    if (ch === '}' || ch === ']') {
      if (open.pop() !== ch) return { json: null, complete: false };
      if (open.length === 0) {
        return { json: text.slice(start, i + 1), complete: true };
      }
    }
  }

  // Truncated: close the string and any open container.
  let tail = text.slice(start);
  if (inString) {
    if (escaped) tail = tail.slice(0, -1);
    tail += '"';
  }
  return { json: tail + open.reverse().join(''), complete: false };
}

/** A cut-off key with no value cannot be closed; drop the fragment and retry. */
function trimDanglingTail(json) {
  let working = json;
  for (let i = 0; i < 6; i += 1) {
    if (!/[,:]\s*[}\]]*\s*$/.test(working)) return working;
    const lastComma = working.lastIndexOf(',');
    // A dangling "key": with no value is not fixable by closing brackets; cut
    // back to the previous comma so the object keeps every complete member.
    if (lastComma === -1) return working;
    const rescan = scan(working.slice(0, lastComma), 0);
    if (!rescan.json) return working;
    working = rescan.json;
  }
  return working;
}

function removeTrailingCommas(json) {
  let current = json;
  for (let i = 0; i < 3; i += 1) {
    const next = current.replace(/,\s*([}\]])/g, '$1');
    if (next === current) return current;
    current = next;
  }
  return current;
}

function attempt(json) {
  try {
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

function parseFrom(source) {
  const start = firstStart(source);
  if (start === -1) return null;

  const scanned = scan(source, start);
  if (!scanned.json) return null;

  // 1. As written.
  const direct = attempt(scanned.json);
  if (direct !== undefined) return direct;

  // 2. Trailing commas.
  const cleaned = removeTrailingCommas(scanned.json);
  const afterClean = attempt(cleaned);
  if (afterClean !== undefined) return afterClean;

  // 3. A cut-off tail: drop the incomplete last member, close, retry.
  if (!scanned.complete) {
    let working = scanned.json;
    for (let i = 0; i < 5; i += 1) {
      working = trimDanglingTail(working);
      const repaired = attempt(removeTrailingCommas(working));
      if (repaired !== undefined) return repaired;
      const cut = working.lastIndexOf(',');
      if (cut === -1) break;
      const rescan = scan(working.slice(0, cut), 0);
      if (!rescan.json) break;
      working = rescan.json;
    }
  }

  return null;
}

/**
 * Parse a model reply into a plain object or array.
 * @param {string} text
 * @returns {object|object[]|null}
 */
export function parseModelJson(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return null;

  // An explicit fence is the most likely wrapper, so try it first.
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    const result = parseFrom(fenced[1]);
    if (result !== null) return result;
  }
  return parseFrom(raw);
}

export default parseModelJson;

/**
 * One stable description of a summary request.
 *
 * The summary page keeps the text it received with the choices that produced
 * it. Comparing the two is how an outdated summary is caught after the student
 * changes the document, length, style, language or focus: the old text is then
 * hidden instead of being shown as if it matched the new choices.
 */

/** A key for the choices of one summary request. Document order is ignored. */
export function summaryRequestKey({ materialIds, length, style, language, focus } = {}) {
  return JSON.stringify({
    materialIds: [...(materialIds ?? [])].sort(),
    length: length ?? null,
    style: style ?? null,
    language: language ?? 'auto',
    focus: String(focus ?? '').trim(),
  });
}

export default summaryRequestKey;

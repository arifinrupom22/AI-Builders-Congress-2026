/**
 * Re-export of the tokeniser helpers the offline teacher relies on.
 *
 * Kept as its own module so `demoTeacher.js` depends on a stable, small surface
 * and cannot accidentally reach into index-building code.
 */
export { contentTokens, tokenize, sentences as splitSentences, detectLanguage, banglaRatio } from '../retrieval/tokenize.js';

/**
 * Strip Markdown formatting and heading lines from a passage before quoting it.
 *
 * The extractor keeps the source Markdown in passage text, so the offline
 * teacher, summary and visuals used to quote lines such as
 * "## ACID properties **Atomicity** guarantees ...". Headings are layout, not
 * sentences; inline emphasis markers are formatting, not words. Removing them
 * here keeps every quoted sentence clean in every local feature.
 */
export function cleanMarkdownForQuoting(text) {
  return String(text ?? '')
    .replace(/\r/g, '')
    // A Markdown heading is a line or inline segment that starts with # after
    // whitespace (or at the start). "C# is ..." has no whitespace before #,
    // so a real language name is never eaten.
    .replace(/(^|\n|\s)#{1,6}\s+[^\n]*/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/[ \t]+$/gm, '');
}

/** Markdown headings inside a passage, in reading order, without the # markers. */
export function extractMarkdownHeadings(text) {
  const headings = [];
  const re = /(^|\n|\s)#{1,6}\s+([^\n#]+)/g;
  let match;
  while ((match = re.exec(String(text ?? ''))) !== null) {
    const heading = match[2].replace(/\s+/g, ' ').trim();
    if (heading && !headings.includes(heading)) headings.push(heading);
  }
  return headings;
}

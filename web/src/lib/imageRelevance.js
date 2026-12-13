/**
 * When is an answer worth offering a picture for?
 *
 * Pictures are optional and must never appear by themselves. The button is
 * offered only for an answer that explains a topic: a grounded answer from the
 * student's material, or a general-knowledge explanation. A greeting, a
 * refusal, a practice set or an AI-unavailable notice has no topic to draw, so
 * it gets no button.
 */
const PICTURE_KINDS = new Set(['grounded', 'general']);

export function shouldOfferImage({ kind, question } = {}) {
  if (!PICTURE_KINDS.has(kind)) return false;
  const text = String(question ?? '').trim();
  // No topic words means nothing to look up or draw.
  if (text.length < 3) return false;
  return true;
}

export default shouldOfferImage;

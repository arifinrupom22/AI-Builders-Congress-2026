/**
 * Figure understanding with a vision model.
 *
 * Only a Gemini key can describe a picture in this deployment: the configured
 * Gemini slot accepts an OpenAI-compatible chat request whose content includes
 * an inline image. No other configured provider is assumed to support images,
 * so the feature reports itself as unavailable instead of sending an image to a
 * model that will ignore it.
 *
 * Rules:
 *  - Describe only what is visible. A label that cannot be read is left out.
 *  - Never invent a measurement, a data point or a relationship.
 *  - The result is JSON, but a tolerant parser accepts a fenced block because
 *    small models wrap their output.
 *  - A failed description is recorded as failed, not silently turned into an
 *    empty description.
 */

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const PROMPT_VERSION = 'figure-vision-1';

export const VISION_PROMPT = `You describe one figure from a student's study material for a searchable figure index.

Return ONLY a JSON object with this shape:
{
  "visible": true,
  "title": "short title of the figure, at most 80 characters",
  "description": "2-4 sentences explaining what the figure shows",
  "labels": ["text that is actually readable in the image"],
  "relationships": ["one sentence about how two visible parts connect"],
  "chart": { "type": "bar|line|pie|scatter|diagram|table|none", "axes": "axis titles only if printed" },
  "uncertain": ["anything that is blurred, cut off or unreadable"]
}

Rules:
- Describe only what you can actually see. Never invent a label, number, axis, unit or relationship.
- Read labels verbatim. Do not translate them.
- If the image is too small, blank, a logo or unreadable, return {"visible": false, "title": "", "description": "", "labels": [], "relationships": [], "chart": null, "uncertain": ["unreadable"]}.
- Do not guess a measurement from the drawing. A value counts only when it is printed.
- Do not add advice for the student, a citation, or a page number.`;

function geminiSlot(config) {
  const slots = [config?.ai, ...(config?.ai?.fallbacks ?? [])].filter(Boolean);
  return (
    slots.find(
      (slot) =>
        slot.providerId === 'gemini' &&
        slot.configured !== false &&
        typeof slot.apiKey === 'string' &&
        slot.apiKey.length > 0 &&
        typeof slot.baseUrl === 'string' &&
        slot.baseUrl.length > 0,
    ) ?? null
  );
}

/** Strip a fenced block or surrounding prose and parse the first JSON object. */
export function parseVisionJson(text) {
  if (typeof text !== 'string' || text.trim() === '') return null;
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    const value = JSON.parse(candidate.slice(start, end + 1));
    return value && typeof value === 'object' ? value : null;
  } catch {
    return null;
  }
}

function cleanList(value, max = 24, chars = 160) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of value) {
    const text = String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, chars);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= max) break;
  }
  return out;
}

/** Turn a raw model reply into a stored description, or null when unusable. */
export function normaliseDescription(raw) {
  if (!raw || raw.visible === false) return null;
  const title = String(raw.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const description = String(raw.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 1200);
  if (!description) return null;
  const chartType = String(raw.chart?.type ?? 'none').toLowerCase();
  const chart =
    chartType && chartType !== 'none'
      ? {
          type: chartType.slice(0, 20),
          axes: String(raw.chart?.axes ?? '').replace(/\s+/g, ' ').trim().slice(0, 160) || null,
        }
      : null;
  return {
    title: title || null,
    description,
    labels: cleanList(raw.labels, 24, 80),
    relationships: cleanList(raw.relationships, 8, 260),
    chart,
    uncertain: cleanList(raw.uncertain, 8, 200),
  };
}

export function createVision({ config, logger = null }) {
  const slot = geminiSlot(config);
  const enabled = config?.vision?.enabled !== false && Boolean(slot);
  const model = config?.vision?.model || slot?.model || 'gemini-2.5-flash';
  const timeoutMs = config?.vision?.timeoutMs ?? 30000;

  /**
   * @param {{buffer:Buffer, mimeType:string, pageNumber:number, figureNumber:number}} figure
   * @returns {Promise<{ok:boolean, description?:object, error?:string, provider?:string, model?:string, promptVersion?:string}>}
   */
  async function describeFigure({ buffer, mimeType = 'image/png', pageNumber = 0, figureNumber = 0 } = {}) {
    if (!enabled) return { ok: false, error: 'vision_not_configured' };
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) return { ok: false, error: 'empty_image' };
    if (buffer.length > MAX_IMAGE_BYTES) return { ok: false, error: 'image_too_large' };

    const endpoint = `${slot.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    const body = {
      model,
      temperature: 0.1,
      max_tokens: 700,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: `${VISION_PROMPT}\n\nThis is figure ${figureNumber} on page ${pageNumber}.` },
            {
              type: 'image_url',
              image_url: { url: `data:${mimeType};base64,${buffer.toString('base64')}` },
            },
          ],
        },
      ],
    };

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${slot.apiKey}`,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        logger?.warn?.('figure description rejected', {
          status: response.status,
          model,
        });
        return { ok: false, error: `provider_${response.status}` };
      }
      const data = await response.json().catch(() => null);
      const text = data?.choices?.[0]?.message?.content;
      const description = normaliseDescription(parseVisionJson(text));
      if (!description) return { ok: false, error: 'unreadable_figure' };
      return {
        ok: true,
        description,
        provider: 'gemini',
        model,
        promptVersion: PROMPT_VERSION,
      };
    } catch (err) {
      logger?.warn?.('figure description failed', {
        code: err?.code ?? null,
        message: err?.message ?? null,
      });
      return { ok: false, error: err?.name === 'TimeoutError' ? 'vision_timeout' : 'vision_failed' };
    }
  }

  return {
    enabled,
    model,
    provider: enabled ? 'gemini' : null,
    promptVersion: PROMPT_VERSION,
    describeFigure,
  };
}

export default createVision;

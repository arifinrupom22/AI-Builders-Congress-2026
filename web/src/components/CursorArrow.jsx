/**
 * The pointer: one tinted arrow that follows the mouse.
 *
 * The system cursor is hidden and this arrow is drawn on a fixed canvas above
 * the app, so moving the mouse never re-renders the page. Its colour is read
 * from the live design: the current section's two hues when the page has an
 * identity, the app accent when it does not, and light or dark only changes how
 * bright it burns. That is why the pointer changes with the appearance control
 * and with the section you open.
 *
 * A finger has no cursor to decorate, and reduced motion asks for none, so the
 * arrow is skipped in both cases and the normal pointer stays.
 */
import { useEffect, useRef } from 'react';

/**
 * The arrow as four corners, each with its own rounding radius.
 *
 * The numbers were measured off the reference artwork: a blunt, heavily rounded
 * tip that reaches (0, 0), a barb at mid height on the right, a notch where the
 * right edge turns into the leg, and the foot at the bottom. The tip corner's
 * own point sits outside the visible shape — it is the arc that cuts it back to
 * (0, 0) — which is why leaving it unrounded gave a long, crooked spike.
 */
const ARROW = [
  { x: -2.0, y: -2.0, r: 1.4 },
  { x: 19.0, y: 8.76, r: 0.9 },
  { x: 11.9, y: 12.35, r: 0.8 },
  { x: 8.8, y: 18.9, r: 0.9 },
];
/** How big the arrow is drawn, in CSS pixels per unit of the shape above. */
const ARROW_SCALE = 1.3;
/** How quickly the arrow settles onto the pointer (0 = never, 1 = instantly). */
const ARROW_FOLLOW = 0.55;
/** How long the click squeeze lasts, in milliseconds. */
const PRESS_MS = 150;

function parseColor(value) {
  const text = String(value ?? '').trim();
  const hex = text.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (hex) {
    const raw = hex[1].length === 3 ? hex[1].replace(/./g, (char) => char + char) : hex[1];
    return {
      r: parseInt(raw.slice(0, 2), 16),
      g: parseInt(raw.slice(2, 4), 16),
      b: parseInt(raw.slice(4, 6), 16),
    };
  }
  const rgb = text.match(/rgba?\(([^)]+)\)/i);
  if (rgb) {
    const [r, g, b] = rgb[1].split(/[,\s/]+/).map(Number);
    if ([r, g, b].every(Number.isFinite)) return { r, g, b };
  }
  return null;
}

function hslToRgb(hue, saturation, lightness) {
  const h = ((hue % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = lightness - c / 2;
  const [r1, g1, b1] =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x];
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

/**
 * The colours this moment's design asks for.
 *
 * With no section hue the pointer is the app's blue; on a section that has its
 * own identity it takes that identity's first hue, so the pointer belongs to the
 * page it is on. Light and dark only change how bright it burns.
 */
function readPalette(hue) {
  const root = document.documentElement;
  let accent = null;
  try {
    accent = parseColor(window.getComputedStyle(root).getPropertyValue('--c-accent'));
  } catch {
    accent = null;
  }
  const dark = root.getAttribute('data-theme') === 'dark';
  const primaryHue = Number(hue);
  if (!Number.isFinite(primaryHue)) {
    return { dark, accent: accent ?? { r: 47, g: 95, b: 208 } };
  }
  return {
    dark,
    accent: hslToRgb(primaryHue, dark ? 0.95 : 0.82, dark ? 0.68 : 0.5),
  };
}

/**
 * Trace the arrow with real corner arcs.
 *
 * arcTo rounds a corner from the edge it arrives on to the edge it leaves on,
 * so each corner keeps its own radius and the tip ends up blunt rather than
 * spiked. The path starts halfway along an edge, never at a corner: arcTo starts
 * its corner where the rounding becomes tangent, and starting anywhere else
 * leaves a straight gap that closePath turns into a spike off the tip.
 */
function traceArrow(ctx) {
  const corners = ARROW;
  const count = corners.length;
  ctx.beginPath();
  ctx.moveTo((corners[0].x + corners[1].x) / 2, (corners[0].y + corners[1].y) / 2);
  for (let index = 1; index <= count; index += 1) {
    const corner = corners[index % count];
    const target = corners[(index + 1) % count];
    ctx.arcTo(corner.x, corner.y, target.x, target.y, corner.r);
  }
  ctx.closePath();
}

/**
 * Draw the arrow itself.
 *
 * This is a solid, opaque glyph, so it is painted with plain source-over
 * compositing. A light edge around a dark theme's arrow and a dark edge around a
 * light theme's keeps it readable over any panel underneath it.
 */
function drawArrow(ctx, x, y, scale, palette) {
  const size = ARROW_SCALE * scale;
  const fill = `rgb(${palette.accent.r}, ${palette.accent.g}, ${palette.accent.b})`;
  const outline = palette.dark ? 'rgba(6, 10, 18, 0.9)' : 'rgba(255, 255, 255, 0.95)';

  ctx.save();
  ctx.globalCompositeOperation = 'source-over';
  ctx.translate(x, y);
  ctx.scale(size, size);
  traceArrow(ctx);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 1.4;
  ctx.strokeStyle = outline;
  ctx.stroke();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
}

export function CursorArrow({ hue = null }) {
  const canvasRef = useRef(null);
  const refreshRef = useRef(null);
  const hueRef = useRef(hue);

  useEffect(() => {
    hueRef.current = hue;
    refreshRef.current?.();
  }, [hue]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const finePointer = window.matchMedia?.('(pointer: fine)')?.matches !== false;
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches === true;
    if (!finePointer || reducedMotion) return undefined;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    let width = 0;
    let height = 0;
    let palette = readPalette(hueRef.current);

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      needsDraw = true;
    };

    // The palette follows the theme control: <html data-theme> is what the
    // stylesheet swaps, so watching that attribute is watching the design.
    const refresh = () => {
      palette = readPalette(hueRef.current);
      needsDraw = true;
    };
    refreshRef.current = refresh;
    const observer = new MutationObserver(refresh);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    const pointer = { x: -100, y: -100, active: false };
    // The arrow eases onto the pointer instead of being welded to it, which is
    // what makes a cursor feel like part of the page rather than a system glyph.
    const cursor = { x: -100, y: -100 };
    let pressedAt = 0;
    let needsDraw = true;
    let frameId = 0;

    resize();

    const onMove = (event) => {
      if (!pointer.active) {
        cursor.x = event.clientX;
        cursor.y = event.clientY;
      }
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      pointer.active = true;
      needsDraw = true;
    };

    const onDown = (event) => {
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      pointer.active = true;
      pressedAt = performance.now();
      needsDraw = true;
    };

    const onLeave = () => {
      pointer.active = false;
      needsDraw = true;
    };

    const frame = () => {
      const dx = pointer.x - cursor.x;
      const dy = pointer.y - cursor.y;
      const settled = Math.abs(dx) < 0.05 && Math.abs(dy) < 0.05;
      if (settled) {
        cursor.x = pointer.x;
        cursor.y = pointer.y;
      } else {
        cursor.x += dx * ARROW_FOLLOW;
        cursor.y += dy * ARROW_FOLLOW;
      }
      const pressing = performance.now() - pressedAt < PRESS_MS;

      // Idle frames cost nothing: the canvas is only cleared and repainted when
      // the arrow moved, the theme changed or a click is still squeezing.
      if (needsDraw || !settled || pressing) {
        ctx.clearRect(0, 0, width, height);
        if (pointer.active) {
          // A short squeeze on click: the arrow answers the press.
          const squeeze = Math.max(0, 1 - (performance.now() - pressedAt) / PRESS_MS);
          drawArrow(ctx, cursor.x, cursor.y, 1 - squeeze * 0.16, palette);
        }
        needsDraw = false;
      }
      frameId = window.requestAnimationFrame(frame);
    };
    frameId = window.requestAnimationFrame(frame);

    const onVisibility = () => {
      if (document.hidden) {
        window.cancelAnimationFrame(frameId);
        frameId = 0;
      } else if (!frameId) {
        needsDraw = true;
        frameId = window.requestAnimationFrame(frame);
      }
    };

    // The arrow replaces the system pointer; nothing else draws one.
    document.documentElement.classList.add('cursor-arrow');
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onDown, { passive: true });
    document.addEventListener('pointerleave', onLeave);
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.cancelAnimationFrame(frameId);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown);
      document.removeEventListener('pointerleave', onLeave);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
      document.documentElement.classList.remove('cursor-arrow');
      observer.disconnect();
      refreshRef.current = null;
    };
  }, []);

  return <canvas ref={canvasRef} className="cursor-arrow-canvas" aria-hidden="true" />;
}

export default CursorArrow;

/**
 * The pointer trail: fine smoke that rises off the cursor.
 *
 * Everything is drawn on one fixed canvas above the app, so moving the mouse
 * never re-renders the page. The colours are read from the live theme tokens
 * (the accent) and mixed with the current section's hue, which is what makes the
 * trail change with the light/dark control and with the section you open, while
 * the smoke itself keeps the same shape in both themes.
 *
 * Motion is the whole point of it, so it is skipped on a coarse pointer (a
 * finger has no cursor) and when the visitor asked for reduced motion.
 */
import { useEffect, useRef } from 'react';

/** Never more than this many wisps on screen, however fast the pointer moves. */
const MAX_PARTICLES = 160;
/** How far the pointer travels before another wisp is left behind. */
const SPAWN_DISTANCE = 11;
/**
 * The pointer arrow as four corners, each with its own rounding radius.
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
 * With no section hue the cursor is the app's blue; on a section that has its
 * own identity the smoke takes that identity's two hues, so the trail belongs
 * to the page it is on. Light and dark only change how bright it burns.
 */
function readPalette(hue, hue2) {
  const root = document.documentElement;
  let accent = null;
  try {
    accent = parseColor(window.getComputedStyle(root).getPropertyValue('--c-accent'));
  } catch {
    accent = null;
  }
  const dark = root.getAttribute('data-theme') === 'dark';
  const primaryHue = Number(hue);
  const secondaryHue = Number(hue2);
  if (!Number.isFinite(primaryHue)) {
    return {
      dark,
      accent: accent ?? { r: 47, g: 95, b: 208 },
      glow: hslToRgb(228, dark ? 0.95 : 0.8, dark ? 0.62 : 0.45),
    };
  }
  return {
    dark,
    accent: hslToRgb(primaryHue, dark ? 0.95 : 0.82, dark ? 0.68 : 0.5),
    glow: hslToRgb(
      Number.isFinite(secondaryHue) ? secondaryHue : primaryHue + 40,
      dark ? 0.92 : 0.78,
      dark ? 0.62 : 0.46,
    ),
  };
}

/**
 * One soft puff, drawn once and then scaled for every wisp: cheaper than
 * building a radial gradient per particle per frame, and it looks the same.
 */
function makeSprite(color) {
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, `rgba(${color.r}, ${color.g}, ${color.b}, 0.95)`);
  gradient.addColorStop(0.4, `rgba(${color.r}, ${color.g}, ${color.b}, 0.34)`);
  gradient.addColorStop(1, `rgba(${color.r}, ${color.g}, ${color.b}, 0)`);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  return canvas;
}

/**
 * Trace the arrow with real corner arcs.
 *
 * arcTo rounds a corner from the edge it arrives on to the edge it leaves on,
 * so each corner keeps its own radius and the tip ends up blunt rather than
 * spiked. The path starts at the point where the tip's rounding ends, so the
 * walk can round every corner in order and close on the one it began with.
 */
function traceArrow(ctx) {
  const corners = ARROW;
  const count = corners.length;

  // Begin halfway along an edge, never at a corner: arcTo starts its corner at
  // the point where the rounding becomes tangent, and starting anywhere else
  // leaves a straight gap that closePath turns into a spike off the tip.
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
 * compositing. Mixing it into the smoke's additive pass washed its fill out to
 * the point where the outline and the body ran together and the arrow read as a
 * crooked sliver.
 */
function drawArrow(ctx, x, y, scale, palette) {
  const size = ARROW_SCALE * scale;
  const fill = `rgb(${palette.accent.r}, ${palette.accent.g}, ${palette.accent.b})`;
  // A light edge around a dark theme's arrow and a dark edge around a light
  // theme's, so it stays readable over any panel underneath it.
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

export function CursorSmoke({ hue = null, hue2 = null }) {
  const canvasRef = useRef(null);
  const refreshRef = useRef(null);
  const huesRef = useRef({ hue, hue2 });

  useEffect(() => {
    huesRef.current = { hue, hue2 };
    refreshRef.current?.();
  }, [hue, hue2]);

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
    let palette = readPalette(huesRef.current.hue, huesRef.current.hue2);
    let spriteAccent = makeSprite(palette.accent);
    let spriteGlow = makeSprite(palette.glow);

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    // The palette follows the theme control: <html data-theme> is what the
    // stylesheet swaps, so watching that attribute is watching the design.
    const refresh = () => {
      palette = readPalette(huesRef.current.hue, huesRef.current.hue2);
      spriteAccent = makeSprite(palette.accent);
      spriteGlow = makeSprite(palette.glow);
    };
    refreshRef.current = refresh;
    const observer = new MutationObserver(refresh);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    const particles = [];
    const pointer = { x: -100, y: -100, active: false };
    // The arrow eases onto the pointer instead of being welded to it, which is
    // what makes a cursor feel like part of the page rather than a system glyph.
    const cursor = { x: -100, y: -100 };
    let pressedAt = 0;
    let lastX = null;
    let lastY = null;
    let residue = 0;

    const emit = (x, y, count) => {
      for (let index = 0; index < count; index += 1) {
        if (particles.length >= MAX_PARTICLES) return;
        particles.push({
          x: x + (Math.random() - 0.5) * 7,
          y: y + (Math.random() - 0.5) * 7,
          vx: (Math.random() - 0.5) * 0.5,
          vy: -(0.22 + Math.random() * 0.5),
          size: 5 + Math.random() * 7,
          growth: 26 + Math.random() * 34,
          life: 0,
          ttl: 52 + Math.random() * 44,
          warm: Math.random() < 0.72,
          alpha: (palette.dark ? 0.46 : 0.32) * (0.55 + Math.random() * 0.7),
        });
      }
    };

    const onMove = (event) => {
      const x = event.clientX;
      const y = event.clientY;
      if (!pointer.active) {
        cursor.x = x;
        cursor.y = y;
      }
      pointer.x = x;
      pointer.y = y;
      pointer.active = true;
      if (lastX === null) {
        lastX = x;
        lastY = y;
        return;
      }
      const distance = Math.hypot(x - lastX, y - lastY);
      if (distance < SPAWN_DISTANCE) return;
      residue += distance;
      lastX = x;
      lastY = y;
      // A fast flick leaves a longer plume than a slow drift.
      emit(x, y, Math.min(4, Math.max(1, Math.round(residue / 34))));
      residue = 0;
    };

    const onDown = (event) => {
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      pointer.active = true;
      pressedAt = performance.now();
      emit(event.clientX, event.clientY, 9);
    };

    const onLeave = () => {
      pointer.active = false;
      lastX = null;
      lastY = null;
    };

    let frameId = 0;
    const frame = () => {
      ctx.clearRect(0, 0, width, height);
      ctx.globalCompositeOperation = palette.dark ? 'lighter' : 'source-over';

      cursor.x += (pointer.x - cursor.x) * ARROW_FOLLOW;
      cursor.y += (pointer.y - cursor.y) * ARROW_FOLLOW;

      for (let index = particles.length - 1; index >= 0; index -= 1) {
        const particle = particles[index];
        particle.life += 1;
        const age = particle.life / particle.ttl;
        if (age >= 1) {
          particles.splice(index, 1);
          continue;
        }
        particle.x += particle.vx + Math.sin((particle.life + particle.size) * 0.05) * 0.22;
        particle.y += particle.vy;
        particle.vy *= 0.992;
        particle.vx *= 0.985;
        const radius = (particle.size + age * particle.growth) * 0.5;
        ctx.globalAlpha = Math.pow(1 - age, 1.7) * particle.alpha;
        ctx.drawImage(
          particle.warm ? spriteAccent : spriteGlow,
          particle.x - radius,
          particle.y - radius,
          radius * 2,
          radius * 2,
        );
      }

      // A soft halo under the arrow, so the plume has a visible source.
      if (pointer.active) {
        const radius = palette.dark ? 34 : 26;
        ctx.globalAlpha = palette.dark ? 0.5 : 0.3;
        ctx.drawImage(spriteAccent, cursor.x - radius, cursor.y - radius, radius * 2, radius * 2);
      }

      ctx.globalAlpha = 1;
      if (pointer.active) {
        // A short squeeze on click: the arrow answers the press.
        const pressed = Math.max(0, 1 - (performance.now() - pressedAt) / 150);
        drawArrow(ctx, cursor.x, cursor.y, 1 - pressed * 0.16, palette);
      }
      frameId = window.requestAnimationFrame(frame);
    };
    frameId = window.requestAnimationFrame(frame);

    const onVisibility = () => {
      if (document.hidden) {
        window.cancelAnimationFrame(frameId);
        frameId = 0;
      } else if (!frameId) {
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

  return <canvas ref={canvasRef} className="cursor-smoke" aria-hidden="true" />;
}

export default CursorSmoke;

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
 * The pointer arrow, in a 24-unit box: a rounded, chunky arrowhead rather than
 * the operating system's thin one. The tip sits at (2.6, 2.6), so that point is
 * what is placed under the real pointer position.
 */
const ARROW = [
  [2.6, 2.6],
  [21.4, 11.6],
  [14, 14.2],
  [11, 21.6],
];
const ARROW_TIP = 2.6;
/** How big the arrow is drawn, in CSS pixels per unit of the box above. */
const ARROW_SCALE = 1.2;
/** How quickly the arrow settles onto the pointer (0 = never, 1 = instantly). */
const ARROW_FOLLOW = 0.42;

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
 * Draw the arrow itself.
 *
 * Stroking the sharp polygon with round joins and then filling it is what gives
 * the soft corners of the reference shape: a path with real corner radii would
 * need arcs for every angle. The contrasting outline is drawn first, slightly
 * wider, so the arrow stays visible on a white card and on a dark panel alike.
 */
function drawArrow(ctx, x, y, scale, palette) {
  const size = ARROW_SCALE * scale;
  const fill = `rgb(${palette.accent.r}, ${palette.accent.g}, ${palette.accent.b})`;
  const outline = palette.dark ? 'rgba(6, 10, 18, 0.72)' : 'rgba(255, 255, 255, 0.94)';

  ctx.save();
  ctx.translate(x - ARROW_TIP * size, y - ARROW_TIP * size);
  ctx.scale(size, size);
  ctx.beginPath();
  ctx.moveTo(ARROW[0][0], ARROW[0][1]);
  for (let index = 1; index < ARROW.length; index += 1) ctx.lineTo(ARROW[index][0], ARROW[index][1]);
  ctx.closePath();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.strokeStyle = outline;
  ctx.lineWidth = 3.6;
  ctx.stroke();
  ctx.strokeStyle = fill;
  ctx.lineWidth = 1.8;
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
        const radius = palette.dark ? 30 : 24;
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

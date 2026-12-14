/**
 * LearnSphere AI pointer: one neon arrow with a graduation cap.
 *
 * The system pointer is hidden while this component is mounted and the app draws
 * its own pointer instead. The arrow is a single SVG element moved with a
 * transform, so pointer movement never re-renders React or repaints the page.
 *
 * Colour: cyan to white to violet, with a soft blue-violet glow, following the
 * supplied artwork. The hue turns to the current section's colour, so the
 * pointer changes with the page it is on without a reload.
 *
 * Size: the 20px box draws an arrow about 18px tall, so it sits on the screen
 * the way the normal system pointer does instead of looking larger.
 * The pointer is skipped on touch screens, on narrow screens and when the
 * visitor asks for reduced motion; in those cases the normal pointer stays
 * exactly as it was.
 */
import { useEffect, useRef } from 'react';
import { sectionFor } from '../lib/sections.js';

/** How quickly the arrow settles onto the pointer (0 = never, 1 = instantly). */
const FOLLOW = 0.4;
/** How far the painted arrow is nudged so its tip sits on the click point.
 *  Scaled with the 20px box (the tip sits at 6,3 of the 48 unit artwork). */
const TIP_OFFSET = { x: -2.5, y: -1.25 };
/** Hue of the artwork's cyan edge; every section is a rotation from this. */
const BASE_HUE = 190;

export function NeonCursor() {
  const ref = useRef(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;

    // A finger has no cursor to decorate, and a narrow screen has no room for a
    // decorative pointer. Both keep the system cursor. The query is watched, so
    // widening the window or docking a tablet brings the arrow back without a
    // reload, and narrowing it hands the normal pointer back.
    const query = window.matchMedia('(pointer: fine) and (min-width: 820px) and (prefers-reduced-motion: no-preference)');

    const pointer = { x: -100, y: -100, seen: false };
    const shown = { x: -100, y: -100 };
    let frameId = 0;
    let pressed = false;
    let hovering = false;

    const paint = () => {
      const x = shown.x + TIP_OFFSET.x;
      const y = shown.y + TIP_OFFSET.y;
      node.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${pressed ? 0.86 : 1})`;
    };

    const frame = () => {
      if (!pointer.seen) {
        frameId = window.requestAnimationFrame(frame);
        return;
      }
      const dx = pointer.x - shown.x;
      const dy = pointer.y - shown.y;
      if (Math.abs(dx) < 0.1 && Math.abs(dy) < 0.1) {
        shown.x = pointer.x;
        shown.y = pointer.y;
        paint();
        // Nothing moves now, so stop looping until the next pointer event.
        frameId = 0;
        return;
      }
      shown.x += dx * FOLLOW;
      shown.y += dy * FOLLOW;
      paint();
      frameId = window.requestAnimationFrame(frame);
    };

    const wake = () => {
      if (!frameId) frameId = window.requestAnimationFrame(frame);
    };

    const onMove = (event) => {
      if (!pointer.seen) {
        // First sighting: land on the pointer instead of flying in from a corner.
        shown.x = event.clientX;
        shown.y = event.clientY;
        pointer.seen = true;
        node.classList.add('is-visible');
      }
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      wake();
    };

    const onDown = () => {
      pressed = true;
      node.classList.add('is-pressed');
      paint();
    };

    const onUp = () => {
      pressed = false;
      node.classList.remove('is-pressed');
      paint();
    };

    const onOver = (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const next = Boolean(
        target?.closest(
          'a, button, input, textarea, select, summary, label, [role="button"], [role="tab"], [data-cursor-hover]',
        ),
      );
      if (next === hovering) return;
      hovering = next;
      node.classList.toggle('is-hovering', hovering);
    };

    const onLeave = () => {
      pointer.seen = false;
      node.classList.remove('is-visible', 'is-hovering');
      pressed = false;
      node.classList.remove('is-pressed');
    };

    const onVisibility = () => {
      if (document.hidden) {
        window.cancelAnimationFrame(frameId);
        frameId = 0;
      } else {
        wake();
      }
    };

    // The pointer takes the colour of the section it is over: every navigation
    // entry supplies its own hues (lib/sections.js), and a move to another page
    // rotates the neon edge and its glow to match. The change is a CSS
    // transition, so it reads as a colour shift, not a flash.
    const onSection = () => {
      const path = (window.location.hash.replace(/^#/, '') || '/').split('?')[0];
      const { hue } = sectionFor(path);
      // Wrap to -180..180 so a rotation always takes the short way round. The
      // value lives on <html>, not on the arrow itself: a custom property set on
      // the same rule that reads it was not re-resolved by Chromium, so the
      // colour only changed on the next unrelated repaint.
      const rotate = (((hue - BASE_HUE + 540) % 360) - 180);
      document.documentElement.style.setProperty('--cursor-rotate', `${rotate}deg`);
    };

    let running = false;

    // A pointer-type or window-width change can happen without a reload; the
    // query is watched for the whole life of the component, so widening the
    // window brings the arrow back and narrowing it hands the normal pointer
    // back, both without a reload.
    const onQueryChange = () => {
      if (query.matches) start();
      else stop();
    };

    const stop = () => {
      window.cancelAnimationFrame(frameId);
      frameId = 0;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointerover', onOver);
      window.removeEventListener('hashchange', onSection);
      document.removeEventListener('pointerleave', onLeave);
      document.removeEventListener('visibilitychange', onVisibility);
      document.documentElement.classList.remove('is-neon-cursor');
      document.documentElement.style.removeProperty('--cursor-rotate');
      node.classList.remove('is-visible', 'is-hovering', 'is-pressed');
      // The next sighting lands on the pointer again instead of gliding in.
      pointer.seen = false;
      running = false;
    };

    const start = () => {
      if (running) return;
      running = true;
      document.documentElement.classList.add('is-neon-cursor');
      onSection();
      window.addEventListener('hashchange', onSection);
      window.addEventListener('pointermove', onMove, { passive: true });
      window.addEventListener('pointerdown', onDown, { passive: true });
      window.addEventListener('pointerup', onUp, { passive: true });
      window.addEventListener('pointerover', onOver, { passive: true });
      document.addEventListener('pointerleave', onLeave);
      document.addEventListener('visibilitychange', onVisibility);
    };

    query.addEventListener('change', onQueryChange);
    if (query.matches) start();

    return () => {
      query.removeEventListener('change', onQueryChange);
      stop();
    };
  }, []);

  return (
    <div ref={ref} className="neon-cursor" aria-hidden="true">
      <svg viewBox="0 0 48 48" width="20" height="20" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="neonCursorGradient" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#36d9ff" />
            <stop offset="50%" stopColor="#ffffff" />
            <stop offset="100%" stopColor="#a855f7" />
          </linearGradient>
          <linearGradient id="neonCursorRing" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0%" stopColor="#a855f7" />
            <stop offset="100%" stopColor="#38bdf8" />
          </linearGradient>
        </defs>

        {/* The glow is a soft copy of the shape, so the arrow reads on any panel. */}
        <g className="neon-cursor__art">
        <g opacity="0.75">
          <path
            d="M6 3 L40 28.5 L24 30.5 L31 44 L24.5 47.5 L17.5 33.5 L6 43 Z"
            fill="none"
            stroke="url(#neonCursorGradient)"
            strokeWidth="5"
            strokeLinejoin="round"
          />
        </g>

        {/* Orbit ring and sparks: small marks from the artwork, not a new UI. */}
        <ellipse
          cx="24"
          cy="24"
          rx="17"
          ry="6.5"
          transform="rotate(-22 24 24)"
          fill="none"
          stroke="url(#neonCursorRing)"
          strokeWidth="1.6"
          opacity="0.85"
        />
        <path d="M9 13.5 L10.4 16.6 L13.5 18 L10.4 19.4 L9 22.5 L7.6 19.4 L4.5 18 L7.6 16.6 Z" fill="#dbeafe" opacity="0.95" />
        <path d="M6.5 24 L7.3 25.8 L9 26.5 L7.3 27.2 L6.5 29 L5.7 27.2 L4 26.5 L5.7 25.8 Z" fill="#bfdbfe" opacity="0.9" />
        <g stroke="#bae6fd" strokeWidth="2.2" strokeLinecap="round" opacity="0.9">
          <path d="M37 8 L38.5 12" />
          <path d="M41.5 12 L44 15.5" />
          <path d="M44 18.5 L47 19.5" />
        </g>

        {/* The pointer itself: white body, neon edge. */}
        <path
          d="M6 3 L40 28.5 L24 30.5 L31 44 L24.5 47.5 L17.5 33.5 L6 43 Z"
          fill="#ffffff"
          fillOpacity="0.94"
          stroke="url(#neonCursorGradient)"
          strokeWidth="2.8"
          strokeLinejoin="round"
        />

        {/* The cap is outside the hue-rotated group on purpose: the arrow takes
            the section colour, but the education cap keeps its own dark colour
            on every page. */}
        </g>

        {/* Graduation cap in the middle: the education mark, kept small. */}
        <g transform="translate(20.5 21) rotate(-8) scale(1.18)">
          <path d="M0 -4.6 L9.4 0 L0 4.6 L-9.4 0 Z" fill="#171044" />
          <path d="M-5.2 1.8 L-5.2 5.4 Q0 8.6 5.2 5.4 L5.2 1.8 Z" fill="#171044" />
          <path d="M9.4 0 L9.4 4.6" stroke="#171044" strokeWidth="1.5" strokeLinecap="round" />
          <circle cx="9.4" cy="5.4" r="1.3" fill="#171044" />
        </g>
      </svg>
    </div>
  );
}

export default NeonCursor;

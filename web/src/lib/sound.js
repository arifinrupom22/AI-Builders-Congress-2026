/**
 * A short click for each navigation entry.
 *
 * The app ships no audio files. Each sound is two oscillator tones built in the
 * browser, so nothing is downloaded and every entry can own a different pitch.
 * The notes come from one pentatonic scale, so any two clicks sound related even
 * though no two are the same.
 *
 * Rules that keep this from being a nuisance:
 *   - nothing plays until the visitor clicks something, because browsers block
 *     audio before a gesture and a page that makes noise on load is hostile,
 *   - the volume is low and the sound is under 150 ms, so it reads as a click,
 *   - sounds are ON by default, as they were before: a quiet click on a menu
 *     entry is part of the app's feel, and the switch in the sidebar turns it
 *     off for anyone who does not want it,
 *   - that choice is remembered.
 */
const STORAGE_KEY = 'learnsphere.navSound';
/** Semitone offsets of a pentatonic scale over two octaves, one per entry. */
const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24, 26, 28, 31];
/** G4: bright enough to hear on a laptop speaker, soft enough to stay quiet. */
const BASE_HZ = 392;

let audio = null;
let enabled = readEnabled();

function readEnabled() {
  try {
    // On unless the visitor turned it off: only their own stored choice counts.
    // An upload or a failed request can never make a sound.
    return window.localStorage.getItem(STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
}

/** One shared AudioContext: creating a new one per click leaks playout threads. */
function context() {
  if (typeof window === 'undefined') return null;
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtor) return null;
  try {
    if (!audio) audio = new AudioCtor();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
    return audio;
  } catch {
    return null;
  }
}

/** Are menu sounds on? */
export function navSoundOn() {
  return enabled;
}

/** Turn menu sounds on or off, and remember it. Returns the new state. */
export function setNavSound(next) {
  enabled = Boolean(next);
  try {
    window.localStorage.setItem(STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    /* the choice simply is not remembered */
  }
  return enabled;
}

/**
 * Play the click that belongs to one navigation entry.
 *
 * @param {number} index position in the navigation list
 * @returns {boolean} true when a sound was actually started
 */
export function playNavSound(index = 0) {
  if (!enabled) return false;
  const ctx = context();
  if (!ctx) return false;

  const now = ctx.currentTime;
  const step = SCALE[Math.abs(Number(index) || 0) % SCALE.length];
  const hz = BASE_HZ * Math.pow(2, step / 12);

  // The body: a short tone that falls a little, which is what makes a click read
  // as a press instead of a beep.
  const body = ctx.createOscillator();
  const bodyGain = ctx.createGain();
  body.type = 'triangle';
  body.frequency.setValueAtTime(hz, now);
  body.frequency.exponentialRampToValueAtTime(hz * 0.78, now + 0.09);
  bodyGain.gain.setValueAtTime(0.0001, now);
  bodyGain.gain.exponentialRampToValueAtTime(0.055, now + 0.008);
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
  body.connect(bodyGain).connect(ctx.destination);
  body.start(now);
  body.stop(now + 0.16);

  // The tick: a quiet high harmonic that gives the press an edge.
  const tick = ctx.createOscillator();
  const tickGain = ctx.createGain();
  tick.type = 'sine';
  tick.frequency.setValueAtTime(hz * 3, now);
  tickGain.gain.setValueAtTime(0.018, now);
  tickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.05);
  tick.connect(tickGain).connect(ctx.destination);
  tick.start(now);
  tick.stop(now + 0.06);

  return true;
}

/**
 * A soft swipe/whoosh for the sign-in <-> sign-up panel motion.
 *
 * The sound follows the motion: moving the panel left sweeps the filter down,
 * moving it right sweeps it up. It is short, quiet and built in the browser,
 * so no audio file is bundled. It respects the same saved sound preference as
 * the menu clicks and never throws when Web Audio is unavailable.
 *
 * @param {'left'|'right'} direction
 * @returns {boolean} true when a sound was actually started
 */
export function playSwipeSound(direction = 'left') {
  if (!enabled) return false;
  const ctx = context();
  if (!ctx || typeof ctx.createBuffer !== 'function') return false;

  try {
    const now = ctx.currentTime;
    const forward = direction !== 'right';
    const duration = 0.42;
    const rate = ctx.sampleRate || 44100;
    const length = Math.max(1, Math.floor(rate * duration));
    const buffer = ctx.createBuffer(1, length, rate);
    const data = buffer.getChannelData(0);
    // Soft brown-ish noise: air moving past the card rather than a harsh hiss.
    let last = 0;
    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.035 * white) / 1.035;
      data[i] = last * 3.2;
    }

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 0.9;
    filter.frequency.setValueAtTime(forward ? 560 : 1900, now);
    filter.frequency.exponentialRampToValueAtTime(forward ? 1900 : 560, now + duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.045, now + 0.07);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start(now);
    source.stop(now + duration + 0.02);

    // A quiet rising/falling note gives the swipe a friendly finish.
    const tone = ctx.createOscillator();
    const toneGain = ctx.createGain();
    tone.type = 'sine';
    tone.frequency.setValueAtTime(forward ? 660 : 520, now);
    tone.frequency.exponentialRampToValueAtTime(forward ? 880 : 440, now + 0.22);
    toneGain.gain.setValueAtTime(0.0001, now);
    toneGain.gain.exponentialRampToValueAtTime(0.018, now + 0.035);
    toneGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    tone.connect(toneGain).connect(ctx.destination);
    tone.start(now);
    tone.stop(now + 0.3);

    return true;
  } catch {
    return false;
  }
}

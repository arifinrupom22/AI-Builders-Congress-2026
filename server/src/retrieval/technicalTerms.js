/**
 * Technical-term recognition and spelling correction for the AI Teacher.
 *
 * A student types "acurator ki?" meaning "what is an actuator?". The retrieval
 * index has never seen "acurator", so the question used to fall through to a
 * general-knowledge answer, where a model read the unknown word as a place.
 *
 * This module fixes the question BEFORE retrieval:
 *
 *   1. A curated engineering dictionary (English term, Bangla forms, subject)
 *      across mechatronics, robotics, electrical, electronics, mechanical,
 *      control systems and computer science.
 *   2. A small, conservative fuzzy match: one edit (two only for long words
 *      when the student's material uses the target term), and only when
 *      exactly one dictionary term is that close. A tie is never guessed -
 *      the caller asks the student instead.
 *   3. Protection for ordinary English words and place names, so "Paris" or
 *      "value" is never "corrected" into a technical term.
 *   4. The uploaded material's own vocabulary decides the confidence: a
 *      correction whose target appears in the student's files is high
 *      confidence, otherwise it is medium and the answer says so.
 *
 * The original question is preserved by the caller; only the search and the
 * generation input use the corrected term.
 */
import { stem, tokenize } from './tokenize.js';

/** One entry per technical term. Bangla forms are the spellings seen in notes. */
const TERM_LIST = [
  // --- mechatronics / robotics -------------------------------------------
  ['actuator', 'mechatronics', ['অ্যাকচুয়েটর', 'অ্যাকুয়েটর', 'একচুয়েটর']],
  ['sensor', 'mechatronics', ['সেন্সর']],
  ['transducer', 'mechatronics', ['ট্রান্সডিউসার']],
  ['encoder', 'mechatronics', ['এনকোডার']],
  ['servo motor', 'mechatronics', ['সার্ভো মোটর']],
  ['servo', 'mechatronics', ['সার্ভো']],
  ['stepper motor', 'mechatronics', ['স্টেপার মোটর']],
  ['motor', 'mechatronics', ['মোটর']],
  ['rotor', 'electrical engineering', ['রোটর']],
  ['solenoid', 'mechatronics', ['সোলেনয়েড']],
  ['relay', 'mechatronics', ['রিলে']],
  ['gearbox', 'mechanical engineering', ['গিয়ারবক্স']],
  ['gearbox', 'mechanical engineering', ['গিয়ারবক্স']],
  ['bearing', 'mechanical engineering', ['বিয়ারিং']],
  ['shaft', 'mechanical engineering', ['শ্যাফট']],
  ['coupling', 'mechanical engineering', ['কাপলিং']],
  ['piston', 'mechanical engineering', ['পিস্টন']],
  ['cylinder', 'mechanical engineering', ['সিলিন্ডার']],
  ['valve', 'mechanical engineering', ['ভালভ']],
  ['pump', 'mechanical engineering', ['পাম্প']],
  ['compressor', 'mechanical engineering', ['কম্প্রেসর']],
  ['conveyor', 'mechanical engineering', ['কনভেয়ার']],
  ['torque', 'mechanical engineering', ['টর্ক']],
  ['friction', 'mechanical engineering', ['ঘর্ষণ']],
  ['hydraulic', 'mechanical engineering', ['হাইড্রোলিক']],
  ['pneumatic', 'mechanical engineering', ['নিউমেটিক']],
  ['robot', 'robotics', ['রোবট']],
  ['robotics', 'robotics', ['রোবোটিক্স']],
  ['mechatronics', 'mechatronics', ['মেকাট্রনিক্স']],
  ['end effector', 'robotics', ['এন্ড ইফেক্টর']],
  ['gripper', 'robotics', ['গ্রিপার']],
  ['manipulator', 'robotics', ['ম্যানিপুলেটর']],
  ['kinematics', 'robotics', ['কাইনেমেটিক্স']],
  ['degrees of freedom', 'robotics', ['ডিগ্রি অব ফ্রিডম']],

  // --- control systems ----------------------------------------------------
  ['controller', 'control systems', ['নিয়ন্ত্রক', 'কন্ট্রোলার']],
  ['feedback', 'control systems', ['ফিডব্যাক']],
  ['setpoint', 'control systems', ['সেটপয়েন্ট', 'লক্ষ্য মান']],
  ['error signal', 'control systems', ['ত্রুটি সংকেত']],
  ['pid controller', 'control systems', ['পিআইডি নিয়ন্ত্রক']],
  ['proportional gain', 'control systems', ['অনুপাতিক লাভ']],
  ['integrator', 'control systems', ['ইন্টিগ্রেটর']],
  ['thermostat', 'control systems', ['থার্মোস্ট্যাট']],
  ['control system', 'control systems', ['নিয়ন্ত্রণ ব্যবস্থা']],
  ['stability', 'control systems', ['স্থিতিশীলতা']],
  ['overshoot', 'control systems', ['ওভারশুট']],

  // --- electrical engineering --------------------------------------------
  ['voltage', 'electrical engineering', ['ভোল্টেজ']],
  ['current', 'electrical engineering', ['কারেন্ট']],
  ['resistance', 'electrical engineering', ['রোধ']],
  ['resistor', 'electrical engineering', ['রেজিস্টর']],
  ['capacitor', 'electrical engineering', ['ক্যাপাসিটর']],
  ['inductor', 'electrical engineering', ['ইন্ডাক্টর']],
  ['inductance', 'electrical engineering', ['ইন্ডাক্ট্যান্স']],
  ['capacitance', 'electrical engineering', ['ক্যাপাসিট্যান্স']],
  ['impedance', 'electrical engineering', ['ইম্পিড্যান্স']],
  ['transformer', 'electrical engineering', ['ট্রান্সফর্মার']],
  ['generator', 'electrical engineering', ['জেনারেটর']],
  ['alternator', 'electrical engineering', ['অল্টারনেটর']],
  ['inverter', 'electrical engineering', ['ইনভার্টার']],
  ['rectifier', 'electronics', ['রেক্টিফায়ার']],
  ['circuit breaker', 'electrical engineering', ['সার্কিট ব্রেকার']],
  ['fuse', 'electrical engineering', ['ফিউজ']],
  ['battery', 'electrical engineering', ['ব্যাটারি']],
  ['power supply', 'electrical engineering', ['পাওয়ার সাপ্লাই']],
  ['phase', 'electrical engineering', ['ফেজ']],
  ['frequency', 'electrical engineering', ['কম্পাঙ্ক']],

  // --- electronics --------------------------------------------------------
  ['diode', 'electronics', ['ডায়োড']],
  ['transistor', 'electronics', ['ট্রানজিস্টর']],
  ['mosfet', 'electronics', ['মসফেট']],
  ['amplifier', 'electronics', ['অ্যামপ্লিফায়ার']],
  ['op-amp', 'electronics', ['অপ-অ্যাম্প']],
  ['oscillator', 'electronics', ['অসিলেটর']],
  ['microcontroller', 'electronics', ['মাইক্রোকন্ট্রোলার']],
  ['microprocessor', 'electronics', ['মাইক্রোপ্রসেসর']],
  ['breadboard', 'electronics', ['ব্রেডবোর্ড']],
  ['potentiometer', 'electronics', ['পটেনশিওমিটার']],
  ['logic gate', 'electronics', ['লজিক গেট']],
  ['flip-flop', 'electronics', ['ফ্লিপ-ফ্লপ']],
  ['multiplexer', 'electronics', ['মাল্টিপ্লেক্সার']],
  ['analog', 'electronics', ['অ্যানালগ']],
  ['digital', 'electronics', ['ডিজিটাল']],

  // --- computer science ---------------------------------------------------
  ['algorithm', 'computer science', ['অ্যালগরিদম']],
  ['compiler', 'computer science', ['কম্পাইলার']],
  ['interpreter', 'computer science', ['ইন্টারপ্রিটার']],
  ['recursion', 'computer science', ['রিকারশন']],
  ['database', 'computer science', ['ডেটাবেস']],
  ['normalisation', 'computer science', ['নরমালাইজেশন']],
  ['encryption', 'computer science', ['এনক্রিপশন']],
  ['protocol', 'computer science', ['প্রোটোকল']],
  ['router', 'computer science', ['রাউটার']],
  ['firewall', 'computer science', ['ফায়ারওয়াল']],
  ['bandwidth', 'computer science', ['ব্যান্ডউইথ']],
  ['latency', 'computer science', ['লেটেন্সি']],
  ['processor', 'computer science', ['প্রসেসর']],
  ['register', 'computer science', ['রেজিস্টার']],
  ['cache', 'computer science', ['ক্যাশ']],
  ['thread', 'computer science', ['থ্রেড']],
  ['deadlock', 'computer science', ['ডেডলক']],
  ['scheduler', 'computer science', ['শিডিউলার']],
  ['hash table', 'computer science', ['হ্যাশ টেবিল']],
  ['linked list', 'computer science', ['লিংকড লিস্ট']],
  ['binary tree', 'computer science', ['বাইনারি ট্রি']],
  ['stack', 'computer science', ['স্ট্যাক']],
  ['queue', 'computer science', ['কিউ']],
  ['operating system', 'computer science', ['অপারেটিং সিস্টেম']],
  ['machine learning', 'computer science', ['মেশিন লার্নিং']],
  ['neural network', 'computer science', ['নিউরাল নেটওয়ার্ক']],

  // --- mechanical / general engineering ----------------------------------
  ['thermodynamics', 'mechanical engineering', ['তাপগতিবিদ্যা']],
  ['entropy', 'mechanical engineering', ['এনট্রপি']],
  ['enthalpy', 'mechanical engineering', ['এনথালপি']],
  ['turbine', 'mechanical engineering', ['টারবাইন']],
  ['boiler', 'mechanical engineering', ['বয়লার']],
  ['heat exchanger', 'mechanical engineering', ['হিট এক্সচেঞ্জার']],
  ['internal combustion engine', 'mechanical engineering', ['অন্তর্দহন ইঞ্জিন']],
  ['stress', 'mechanical engineering', ['পীড়ন']],
  ['strain', 'mechanical engineering', ['বিকৃতি']],
  ['fatigue', 'mechanical engineering', ['ক্লান্তি']],
];

/** Everyday English words and place names that must never be "corrected". */
const PROTECTED_WORDS = new Set([
  // Common words that sit one edit away from an engineering term.
  'value', 'values', 'valued', 'meter', 'metre', 'meters', 'metres', 'liter', 'litre',
  'power', 'motorway', 'sensorium', 'currents', 'resistance', 'resistant', 'phase',
  'contact', 'contract', 'conduct', 'conductor', 'process', 'processor', 'program',
  'programme', 'problem', 'question', 'answer', 'science', 'sciences', 'student',
  'machine', 'nature', 'future', 'picture', 'lecture', 'feature', 'measure',
  // Common words one edit away from a technical term ("correct" -> "current").
  'correct', 'incorrect', 'right', 'wrong', 'true', 'false', 'valid', 'invalid', 'really',
  'actually', 'exact', 'sure', 'explain', 'describe', 'define', 'statement',
  'matter', 'matters', 'mattered',
  // People and places. A location question must stay a location question.
  'paris', 'london', 'rome', 'berlin', 'madrid', 'lisbon', 'vienna', 'prague', 'dhaka',
  'delhi', 'kolkata', 'mumbai', 'karachi', 'lahore', 'tokyo', 'kyoto', 'beijing', 'shanghai',
  'seoul', 'bangkok', 'hanoi', 'jakarta', 'manila', 'dubai', 'doha', 'cairo', 'nairobi',
  'lagos', 'accra', 'toronto', 'ottawa', 'boston', 'chicago', 'houston', 'denver', 'seattle',
  'sydney', 'melbourne', 'auckland', 'moscow', 'kiev', 'kyiv', 'athens', 'istanbul', 'tehran',
  'baghdad', 'damascus', 'amman', 'beirut', 'riyadh', 'muscat', 'malta', 'cyprus', 'nepal',
  'bhutan', 'mongolia', 'brazil', 'argentina', 'chile', 'peru', 'mexico', 'canada', 'france',
  'germany', 'italy', 'spain', 'portugal', 'poland', 'russia', 'china', 'japan', 'korea',
  'vietnam', 'thailand', 'malaysia', 'singapore', 'indonesia', 'philippines', 'australia',
  'egypt', 'kenya', 'nigeria', 'ghana', 'morocco', 'tunisia', 'algeria', 'ethiopia',
  'bangladesh', 'pakistan', 'india', 'srilanka', 'myanmar', 'afghanistan', 'turkey',
  // These names are close to mechanical terminology (Tarique -> torque) but
  // must remain people when the question is about Bangladeshi politics.
  'sheikh', 'hasina', 'tareq', 'tarique', 'rahman', 'khaleda', 'zia',
]);

function buildDictionary() {
  const forms = new Map(); // written form -> { term, subject }
  const byTerm = new Map(); // lower-case term -> { term, subject, forms[] }
  const subjectOf = new Map();

  for (const [term, subject, banglaForms] of TERM_LIST) {
    const key = term.toLowerCase();
    if (!byTerm.has(key)) byTerm.set(key, { term, subject, forms: [] });
    const entry = byTerm.get(key);
    if (!entry.forms.includes(term)) entry.forms.push(term);
    for (const form of banglaForms) {
      const normalised = form.normalize('NFC');
      if (!entry.forms.includes(normalised)) entry.forms.push(normalised);
    }
    subjectOf.set(key, subject);
  }

  for (const entry of byTerm.values()) {
    for (const form of entry.forms) {
      const key = form.toLowerCase().normalize('NFC');
      // A form listed by two terms is ambiguous by construction; keep the first
      // and let the tie logic report uncertainty when it matters.
      if (!forms.has(key)) forms.set(key, { term: entry.term, subject: entry.subject });
    }
  }

  return { forms, byTerm, subjectOf };
}

const DICTIONARY = buildDictionary();

export const TECHNICAL_TERM_COUNT = DICTIONARY.byTerm.size;

/** Are all letters Latin (so lower-casing and stemming are safe)? */
function isLatinWord(word) {
  return /^[A-Za-z0-9-]+$/.test(word);
}

/**
 * Optimal string alignment distance (Levenshtein plus adjacent transposition),
 * with an early exit once the distance is already too large to matter.
 */
function editDistance(a, b, max) {
  if (a === b) return 0;
  const lengthA = a.length;
  const lengthB = b.length;
  if (Math.abs(lengthA - lengthB) > max) return max + 1;

  let previous = Array.from({ length: lengthB + 1 }, (_, index) => index);
  let beforePrevious = null;

  for (let i = 1; i <= lengthA; i += 1) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= lengthB; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
      if (
        beforePrevious &&
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        value = Math.min(value, beforePrevious[j - 2] + 1);
      }
      current[j] = value;
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > max) return max + 1;
    beforePrevious = previous;
    previous = current;
  }

  return previous[lengthB];
}

function normaliseWord(word) {
  return String(word ?? '').trim().normalize('NFC');
}

/**
 * Correct technical terms in one query.
 *
 * @param {{query:string, vocabulary?:Iterable<string>, maxCorrections?:number}} params
 * @returns {{
 *   original:string,
 *   corrected:string,
 *   corrections:Array<{written:string, corrected:string, term:string, subject:string, confidence:string, inMaterial:boolean}>,
 *   uncertain:Array<{written:string, candidates:Array<{term:string, subject:string, corrected:string}>}>,
 *   detectedTerms:Array<{term:string, subject:string, written:string}>,
 *   subject:string|null,
 *   term:string|null
 * }}
 */
export function correctTechnicalQuery({ query, vocabulary = [], maxCorrections = 3 }) {
  const original = String(query ?? '');
  const materialStems = new Set();
  for (const entry of vocabulary ?? []) {
    const stemmed = stem(String(entry).toLowerCase());
    if (stemmed) materialStems.add(stemmed);
  }

  // The student's own words, in order, so the correction can be put back into
  // the sentence without changing anything else about it.
  const tokens = [...original.matchAll(/[\p{L}\p{M}\p{N}-]+/gu)].map((match) => ({
    text: match[0],
    index: match.index,
  }));

  const corrections = [];
  const uncertain = [];
  const detectedTerms = [];
  const replacements = new Map();

  for (let tokenIndex = 0; tokenIndex < tokens.length; tokenIndex += 1) {
    const token = tokens[tokenIndex];
    const raw = normaliseWord(token.text);
    if (!raw || /^\d+$/.test(raw)) continue;
    if (token.text.length < 5) continue;

    const lookup = raw.toLowerCase();
    if (PROTECTED_WORDS.has(lookup)) continue;

    const known = DICTIONARY.forms.get(lookup);
    if (known) {
      detectedTerms.push({ term: known.term, subject: known.subject, written: raw });
      continue;
    }

    // A capitalized word beside another capitalized word is normally a name,
    // not a misspelling of an engineering term. Exact dictionary terms were
    // handled above, so this protects names such as "Tarique Rahman" without
    // hiding a correctly written "Torque" from the technical-term detector.
    const capitalized = /^[A-Z][a-z]/.test(raw);
    const adjacentCapitalizedName = capitalized && tokens.some((other, otherIndex) => {
      if (otherIndex === tokenIndex || !/^[A-Z][a-z]/.test(other.text)) return false;
      const gap = other.index > token.index
        ? other.index - (token.index + token.text.length)
        : token.index - (other.index + other.text.length);
      return gap >= 0 && gap <= 1;
    });
    if (adjacentCapitalizedName) continue;

    // A word the material itself uses is a real word for this student, even if
    // it is not in the dictionary. Only a dictionary target may replace it.
    const latin = isLatinWord(raw);
    const stems = latin ? [stem(lookup)] : [lookup];
    if (stems.some((value) => materialStems.has(value))) continue;

    // "acurator" is two substitutions away from "actuator", so long words get
    // two edits. Short words keep one: at two edits an ordinary word is close
    // to too many technical terms, and a wrong guess costs the student an answer.
    const maxDistance = raw.length >= 7 ? 2 : 1;
    let best = maxDistance + 1;
    let bestCandidates = [];

    for (const [form, entry] of DICTIONARY.forms) {
      if (Math.abs(form.length - lookup.length) > maxDistance) continue;
      const distance = editDistance(lookup, form, maxDistance);
      if (distance === 0) continue;
      if (distance < best) {
        best = distance;
        bestCandidates.length = 0;
        bestCandidates.push({ ...entry, corrected: form });
        continue;
      }
      if (distance === best && !bestCandidates.some((candidate) => candidate.corrected === form)) {
        bestCandidates.push({ ...entry, corrected: form });
      }
    }

    if (best > maxDistance || bestCandidates.length === 0) continue;

    // A two-edit guess is only safe when the student's own material uses the
    // target term. Filter before the tie check so an ordinary word is never
    // offered as a "did you mean" question for terms the notes do not contain.
    if (best >= 2) {
      bestCandidates = bestCandidates.filter((candidate) =>
        materialStems.has(stem(candidate.corrected.toLowerCase())),
      );
      if (bestCandidates.length === 0) continue;
    }

    if (bestCandidates.length > 1) {
      // Two equally good technical terms: never guess. The caller asks.
      uncertain.push({
        written: raw,
        candidates: bestCandidates.slice(0, 3).map((candidate) => ({
          term: candidate.term,
          subject: candidate.subject,
          corrected: candidate.corrected,
        })),
      });
      continue;
    }

    const chosen = bestCandidates[0];
    // A Bangla form is replaced by the Bangla form; a Latin word by the term.
    // Either way the stem is what the material index stores.
    const replacement = chosen.corrected;
    const inMaterial = materialStems.has(stem(replacement.toLowerCase()));

    corrections.push({
      written: raw,
      corrected: replacement,
      term: chosen.term,
      subject: chosen.subject,
      confidence: inMaterial ? 'high' : 'medium',
      inMaterial,
    });
    if (!replacements.has(raw)) replacements.set(raw, replacement);
    if (corrections.length >= maxCorrections) break;
  }

  // Rebuild the sentence by replacing only the corrected words, case-insensitively
  // for Latin and exactly for Bangla. Everything else is byte-identical.
  let corrected = original;
  for (const [written, replacement] of replacements) {
    if (isLatinWord(written)) {
      corrected = corrected.replace(new RegExp(`\\b${written.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'), replacement);
    } else {
      corrected = corrected.split(written).join(replacement);
    }
  }

  const primary = corrections[0] ?? null;
  return {
    original,
    corrected,
    corrections,
    uncertain,
    detectedTerms,
    subject: primary?.subject ?? detectedTerms[0]?.subject ?? null,
    term: primary?.term ?? detectedTerms[0]?.term ?? null,
  };
}

/** True when the word is a known technical term in the dictionary. */
export function isTechnicalTerm(word) {
  return DICTIONARY.forms.has(normaliseWord(word).toLowerCase());
}

export function subjectForTerm(word) {
  return DICTIONARY.forms.get(normaliseWord(word).toLowerCase())?.subject ?? null;
}

export const PROTECTED_WORDS_SET = PROTECTED_WORDS;

export default correctTechnicalQuery;

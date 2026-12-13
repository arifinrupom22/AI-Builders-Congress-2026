import { getActiveLanguage } from './i18n.js';

/**
 * Bangla wording for short, fixed UI notes the server sends as prose.
 *
 * These are interface disclaimers and schedule notes, not learner content and
 * not generated educational text, so they are shown in the interface language.
 * An unknown string is returned unchanged: server wording is never guessed at.
 */
const BANGLA = new Map([
  [
    'These figures are counts of questions you answered and study actions you took. LearnSphere AI does not measure mastery, ability, or learning gain, and makes no claim about academic results.',
    'এই সংখ্যাগুলো আপনার উত্তর দেওয়া প্রশ্ন ও পড়ার কাজের গণনা। LearnSphere AI দক্ষতা, সামর্থ্য বা শেখার অগ্রগতি মাপে না, এবং পরীক্ষার ফল নিয়ে কোনো দাবি করে না।',
  ],
  [
    'Suggestions are based only on the questions you have answered here. One wrong answer on a topic does not mean you have not learned it, so treat this as a prompt to practise, not a diagnosis.',
    'পরামর্শ শুধু এখানে আপনার উত্তর দেওয়া প্রশ্নের ভিত্তিতে। একটি ভুল উত্তর মানে এই নয় যে আপনি বিষয়টি শেখেননি, তাই এটিকে অনুশীলনের ইঙ্গিত ধরুন, রোগনির্ণয় নয়।',
  ],
  [
    'Quiz accuracy is exact-answer performance on questions you submitted. Mastery states are evidence-based estimates from recorded practice, not verified knowledge, grades, or ability.',
    'কুইজের নির্ভুলতা জমা দেওয়া প্রশ্নে সঠিক উত্তরের ফল। দক্ষতার অবস্থা রেকর্ড করা অনুশীলন থেকে প্রমাণভিত্তিক অনুমান, যাচাই করা জ্ঞান, গ্রেড বা সামর্থ্য নয়।',
  ],
  [
    'Revision order combines card due dates, quiz evidence and topics you marked. "Mastered" means the recorded practice meets the published rule; it is not a guarantee of knowledge.',
    'পুনরালোচনার ক্রম কার্ডের সময়সূচি, কুইজের প্রমাণ ও আপনার চিহ্নিত বিষয় মিলিয়ে তৈরি। “দক্ষ” মানে রেকর্ড করা অনুশীলন প্রকাশিত নিয়ম পূরণ করে; এটি জ্ঞানের নিশ্চয়তা নয়।',
  ],
  [
    'Generated locally by extracting text from your own material. No AI provider key is configured, so no text left this machine.',
    'আপনার নিজের উপকরণ থেকে লেখা বেছে স্থানীয়ভাবে তৈরি। কোনো এআই প্রদানকারীর কী নেই, তাই কোনো লেখা এই মেশিন ছাড়েনি।',
  ],
  [
    'Skipped questions are counted as incorrect, which is the usual exam convention.',
    'বাদ দেওয়া প্রশ্ন ভুল হিসেবে গণ্য হয়, পরীক্ষার স্বাভাবিক নিয়ম অনুযায়ী।',
  ],
  [
    'You can generate a fresh quiz on the same topic, or revisit the cited pages for the questions you missed.',
    'একই বিষয়ে নতুন কুইজ তৈরি করতে পারেন, অথবা যে প্রশ্নগুলো মিস করেছেন তার উদ্ধৃত পৃষ্ঠাগুলো আবার দেখুন।',
  ],
  [
    'Full marks. Generate a new quiz on a different topic to keep widening your coverage.',
    'পূর্ণ নম্বর। কভারেজ বাড়াতে অন্য বিষয়ে নতুন কুইজ তৈরি করুন।',
  ],
  [
    'These questions were generated locally by matching definitions in your own material. Every option is real text from your documents. No AI model was used.',
    'এই প্রশ্নগুলো আপনার নিজের উপকরণের সংজ্ঞা মিলিয়ে স্থানীয়ভাবে তৈরি। প্রতিটি বিকল্প আপনার নথির সত্যিকারের লেখা। কোনো এআই মডেল ব্যবহার হয়নি।',
  ],
  [
    'Due dates come only from your own flashcard ratings (Again 10 min; Hard, Good and Easy grow the last interval, capped at 120 days). Quiz evidence and mastery labels never move a due date.',
    'সময়সূচি শুধু আপনার নিজের ফ্ল্যাশকার্ড রেটিং থেকে আসে (আবার ১০ মিনিট; কঠিন, ভালো ও সহজ শেষ ব্যবধান বাড়ায়, সর্বোচ্চ ১২০ দিন)। কুইজের প্রমাণ ও দক্ষতার লেবেল সময়সূচি বদলায় না।',
  ],
]);

/**
 * Notes that carry a count, so they cannot live in the fixed map above.
 * The pattern is anchored, so a different sentence is left alone.
 */
const BANGLA_PATTERNS = [
  {
    pattern:
      /^A strong practice record needs at least (\d+) answered questions across (\d+) quizzes at 90% or higher\. It describes recorded practice, not guaranteed knowledge\.$/,
    template: (questions, quizzes) =>
      `শক্তিশালী অনুশীলন রেকর্ডের জন্য অন্তত ${quizzes}টি কুইজে ৯০% বা তার বেশি নিয়ে মোট ${questions}টি উত্তর দরকার। এটি রেকর্ড করা অনুশীলনের বর্ণনা, জ্ঞানের নিশ্চয়তা নয়।`,
  },
  {
    pattern:
      /^(.+) \((.+)\) wrote these questions from (\d+) verified passages\. Every question cites a passage that was actually retrieved\.$/,
    template: (label, model, count) =>
      `${label} (${model}) ${count}টি যাচাই করা অংশ থেকে এই প্রশ্নগুলো লিখেছে। প্রতিটি প্রশ্ন প্রকৃতপক্ষে পাওয়া একটি অংশ উদ্ধৃত করে।`,
  },
  {
    pattern:
      /^Built locally by selecting and quoting sentences from your own material\. Every citation was checked against the passages that were supplied, and (\d+) were used\. No AI provider key is configured, so no text left this machine\.$/,
    template: (count) =>
      `আপনার নিজের উপকরণ থেকে বাক্য বেছে ও উদ্ধৃত করে স্থানীয়ভাবে তৈরি। সরবরাহ করা অংশের সঙ্গে প্রতিটি উদ্ধৃতি মিলিয়ে দেখা হয়েছে, ${count}টি ব্যবহার হয়েছে। কোনো এআই প্রদানকারীর কী নেই, তাই কোনো লেখা এই মেশিন ছাড়েনি।`,
  },
];

/** The Bangla wording for a known server note, or the note unchanged. */
export function serverText(text, bn = getActiveLanguage() === 'bn') {
  if (!bn || !text) return text;
  const value = String(text).trim();
  const fixed = BANGLA.get(value);
  if (fixed) return fixed;
  for (const { pattern, template } of BANGLA_PATTERNS) {
    const match = value.match(pattern);
    if (match) return template(...match.slice(1));
  }
  return text;
}

export default serverText;

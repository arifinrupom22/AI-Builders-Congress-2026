/**
 * Generate the PDFs used for manual visual verification of the summary page.
 *
 * Writes to the directory given as the first argument (use a temp directory,
 * not the repository):
 *   short-english.pdf    3 pages
 *   long-english.pdf    26 pages, unique facts per page
 *   bangla-control.pdf  14 pages of Bangla
 */
import fs from 'node:fs';
import path from 'node:path';
import { makePdf } from './lib/minimal-pdf.mjs';
import { makeBanglaPdf } from './lib/bangla-pdf.mjs';

const outDir = process.argv[2];
if (!outDir) {
  console.error('usage: node scripts/make-verify-pdfs.mjs <output-dir>');
  process.exit(1);
}
fs.mkdirSync(outDir, { recursive: true });

const shortPages = [
  [
    'Control systems — short notes',
    '',
    'A control system is a set of components that keeps a machine close to a target value.',
    'The controller compares the measured value with the target and computes an error.',
    'A sensor measures the output and sends the measurement back to the controller.',
    'Feedback reduces the effect of disturbances and keeps the output stable under load.',
  ],
  [
    'Types of control',
    '',
    'An open-loop system acts without measuring its output, so a disturbance is never corrected.',
    'A closed-loop system measures its output and corrects the error that it finds.',
    'A proportional controller reacts to the current error with a gain that the designer sets.',
    'An integral term removes the steady-state error that a proportional term leaves behind.',
  ],
  [
    'Stability',
    '',
    'A stable system returns to its target after a disturbance ends.',
    'An unstable system oscillates with growing amplitude until a limit stops it.',
    'The gain margin is the extra gain a loop can take before it becomes unstable.',
  ],
];

const longPages = Array.from({ length: 26 }, (_, index) => {
  const n = index + 1;
  const lines = [
    `Chapter ${n}: control loop case study ${n}`,
    '',
    `This chapter studies control loop number ${n} in a different plant.`,
    `In loop ${n} the measured value is sampled every ten milliseconds by a sensor.`,
    `The controller for loop ${n} uses a proportional gain of 0.${String(n).padStart(2, '0')} and an integral time.`,
    `A disturbance of ${n} units enters the plant and the feedback loop rejects most of it.`,
    `The settling time of loop ${n} is about ${n + 2} seconds under nominal load.`,
    `The key finding for loop ${n} is that feedback keeps the output within tolerance.`,
    `The final remark on page ${n} is that the gain must be retuned when the load changes.`,
  ];
  return lines.join('\n\n');
});

const banglaPages = Array.from({ length: 14 }, (_, index) => {
  const n = index + 1;
  return [
    `নিয়ন্ত্রণ ব্যবস্থা অধ্যায় ${n}`,
    `এই অধ্যায়ে ${n} নম্বর নিয়ন্ত্রণ লুপ নিয়ে আলোচনা করা হয়েছে।`,
    `লুপ ${n}-এ সেন্সর প্রতি দশ মিলিসেকেন্ডে মাপা মান পাঠায়।`,
    `নিয়ন্ত্রক মাপা মান ও লক্ষ্য মানের পার্থক্য হিসাব করে ত্রুটি বের করে।`,
    `লুপ ${n}-এর অনুপাতিক লাভ ${n % 4 + 1} এবং সমাকলন সময় স্থির।`,
    `পৃষ্ঠা ${n}-এর মূল কথা হলো ফিডব্যাক আউটপুটকে সহনসীমার মধ্যে রাখে।`,
  ].join('\n');
});

fs.writeFileSync(path.join(outDir, 'short-english.pdf'), makePdf(shortPages));
fs.writeFileSync(path.join(outDir, 'long-english.pdf'), makePdf(longPages));
fs.writeFileSync(path.join(outDir, 'bangla-control.pdf'), makeBanglaPdf(banglaPages));

console.log('wrote short-english.pdf, long-english.pdf, bangla-control.pdf to', outDir);

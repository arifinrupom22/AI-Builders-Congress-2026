/**
 * Run the curated lexical claim-support calibration and write results.
 *
 * Usage: node eval/calibrate.mjs
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { calibrationMarkdown, runClaimCalibration } from './claimCalibration.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const result = runClaimCalibration();
const outDir = path.join(here, 'results');
await fs.mkdir(outDir, { recursive: true });
await fs.writeFile(path.join(outDir, 'grounding-calibration.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
await fs.writeFile(path.join(outDir, 'grounding-calibration.md'), calibrationMarkdown(result), 'utf8');
console.log(calibrationMarkdown(result));

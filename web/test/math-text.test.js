import test from 'node:test';
import assert from 'node:assert/strict';
import { previewMath } from '../src/lib/mathText.js';

test('streaming maths draft cleans display commands, dfrac and sizing', () => {
  const raw = String.raw`**Derivative:** \dfrac{d}{dx}\bigl(x^3+2x\bigr)=3x^2+2, and \displaystyle x=\frac{-b \pm \sqrt{b^2-4ac}}{2a}.`;
  const out = previewMath(raw);
  assert.match(out, /\(d\)\/\(dx\)\(x³\+2x\)=3x²\+2/);
  assert.match(out, /x=\(-b ± √\(b²-4ac\)\)\/\(2a\)/);
  assert.doesNotMatch(out, /\\[a-zA-Z]/);
});

test('streaming maths draft keeps subtraction after a power and protects code', () => {
  assert.equal(previewMath('x^2-5x+6=0'), 'x²-5x+6=0');
  const raw = 'Use `C:\\temp` and ' + String.raw`\frac{\frac{1}{2}}{3}.`;
  const out = previewMath(raw);
  assert.match(out, /`C:\\temp`/);
  assert.match(out, /\(\(1\)\/\(2\)\)\/\(3\)/);

  const broken = previewMath(String.raw`(Equation 1)\\[2mm]
x` + '\n' + String.raw`A = 15/20 \\` + '\nB');
  assert.doesNotMatch(broken, /\\/);
  assert.match(broken, /\(Equation 1\)\n+x/);
});

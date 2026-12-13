/**
 * Sign-in/sign-up input rules and Firebase error wording.
 *
 * Run with `npm test` in the web workspace.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MIN_PASSWORD,
  confirmProblem,
  displayNameProblem,
  emailProblem,
  isValidEmail,
  passwordProblem,
  verificationNotice,
} from '../src/lib/authValidation.js';
import { firebaseErrorMessage, firebaseErrorText } from '../src/lib/firebaseMessages.js';

test('email validation accepts a normal address and rejects a broken one', () => {
  assert.equal(isValidEmail('learner@example.com'), true);
  assert.equal(emailProblem('learner@example.com'), null);
  assert.equal(emailProblem(''), 'auth.emailRequired');
  assert.equal(emailProblem('learner@'), 'auth.emailInvalid');
  assert.equal(emailProblem('learner example.com'), 'auth.emailInvalid');
});

test('the password minimum is the same one the server enforces', () => {
  assert.equal(MIN_PASSWORD, 10);
  assert.equal(passwordProblem(''), 'auth.passwordRequired');
  assert.equal(passwordProblem('short'), 'auth.passwordShort');
  assert.equal(passwordProblem('123456789'), 'auth.passwordShort');
  assert.equal(passwordProblem('1234567890'), null);
});

test('a password mismatch has its own message, not a length message', () => {
  assert.equal(confirmProblem('longenough1', ''), 'auth.passwordConfirmRequired');
  assert.equal(confirmProblem('longenough1', 'longenough2'), 'auth.passwordMismatch');
  assert.equal(confirmProblem('longenough1', 'longenough1'), null);
});

test('a display name is required and bounded', () => {
  assert.equal(displayNameProblem(''), 'auth.nameRequired');
  assert.equal(displayNameProblem('   '), 'auth.nameRequired');
  assert.equal(displayNameProblem('Ayesha'), null);
  assert.equal(displayNameProblem('x'.repeat(61)), 'auth.nameLong');
});

test('the verification redirect is recognised and nothing else is', () => {
  assert.equal(verificationNotice(new URLSearchParams('verified=1')), 'verified');
  assert.equal(verificationNotice(new URLSearchParams('verified=0')), null);
  assert.equal(verificationNotice(new URLSearchParams('')), null);
  assert.equal(verificationNotice(null), null);
});

test('Firebase errors become user sentences, including the common ones', () => {
  const at = (code) => firebaseErrorMessage({ code });
  assert.match(at('auth/email-already-in-use'), /already has an account/i);
  assert.match(at('auth/invalid-credential'), /Email or password is not correct/i);
  assert.match(at('auth/weak-password'), /at least 10 characters/);
  assert.match(at('auth/too-many-requests'), /Wait a minute/);
  assert.match(at('auth/network-request-failed'), /connection/i);
  assert.match(at('auth/operation-not-allowed'), /not enabled/i);
  assert.match(at('auth/unauthorized-domain'), /Authorized domains/);
  assert.match(at('auth/expired-action-code'), /expired/i);
  // An unknown code must not leak a raw technical message.
  assert.equal(at('auth/some-new-code'), 'Firebase could not complete that request. Try again.');
});

test('a Firebase error follows the interface language', () => {
  const bilingual = (en, bn) => `en:${en}|bn:${bn}`;
  const bangla = firebaseErrorText({ code: 'auth/invalid-credential' }, bilingual);
  assert.match(bangla, /^en:Email or password is not correct\.\|bn:ইমেইল বা পাসওয়ার্ড সঠিক নয়।$/);
  assert.match(firebaseErrorText({ code: 'auth/email-already-in-use' }, bilingual), /\|bn:/);
  // No Bangla text for this one: the English sentence is still shown.
  assert.equal(
    firebaseErrorText({ code: 'auth/requires-recent-login' }, bilingual),
    'Sign in again before this change.',
  );
});

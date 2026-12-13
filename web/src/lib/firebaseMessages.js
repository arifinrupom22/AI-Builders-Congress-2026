/**
 * Human-readable Firebase Authentication errors.
 *
 * Pure data and one lookup function, so the wording is testable without a
 * browser or the Firebase SDK. A raw Firebase message is never shown to a
 * normal user: an unmapped code gets a generic sentence instead.
 */

export const FIREBASE_MESSAGES = {
  'auth/email-already-in-use':
    'This email already has an account. Sign in instead, then resend the verification email if it never arrived.',
  'auth/invalid-email': 'That email address is not valid.',
  'auth/invalid-credential': 'Email or password is not correct.',
  'auth/wrong-password': 'Email or password is not correct.',
  'auth/user-not-found': 'Email or password is not correct.',
  'auth/weak-password': 'Choose a stronger password. Use at least 10 characters.',
  'auth/password-does-not-meet-requirements':
    'Choose another password. The project requires more characters or a stronger password.',
  'auth/missing-password': 'Enter your password.',
  'auth/missing-email': 'Enter your email address.',
  'auth/user-disabled': 'This account is disabled. Contact the project owner.',
  'auth/too-many-requests': 'Too many attempts. Wait a minute and try again.',
  'auth/quota-exceeded':
    'The daily verification-email limit for this project has been reached. Try again later.',
  'auth/network-request-failed': 'Cannot reach Firebase. Check your connection and try again.',
  'auth/operation-not-allowed': 'Email/password sign-in is not enabled in the Firebase project.',
  'auth/invalid-api-key': 'This build has an invalid Firebase API key. Rebuild the frontend with the project values.',
  'auth/api-key-not-valid': 'This build has an invalid Firebase API key. Rebuild the frontend with the project values.',
  'auth/unauthorized-domain':
    'This web address is not an authorised Firebase domain. Add it in Firebase Console → Authentication → Settings → Authorized domains.',
  'auth/unauthorized-continue-uri':
    'The verification redirect address is not authorised in the Firebase project.',
  'auth/invalid-continue-uri': 'The verification redirect address is not valid.',
  'auth/expired-action-code': 'That verification link has expired. Send a new one.',
  'auth/invalid-action-code': 'That verification link is not valid. Send a new one.',
  'auth/user-token-expired': 'Your session expired. Sign in again.',
  'auth/requires-recent-login': 'Sign in again before this change.',
  'auth/internal-error': 'Firebase could not complete that request. Try again in a moment.',
};

/** Bangla wording for the errors a sign-in form shows most often. */
export const FIREBASE_MESSAGES_BN = {
  'auth/email-already-in-use':
    'এই ইমেইলে ইতিমধ্যে একটি অ্যাকাউন্ট আছে। বরং সাইন ইন করুন; যাচাইকরণ মেইল না এলে আবার পাঠান।',
  'auth/invalid-email': 'ইমেইল ঠিকানাটি সঠিক নয়।',
  'auth/invalid-credential': 'ইমেইল বা পাসওয়ার্ড সঠিক নয়।',
  'auth/wrong-password': 'ইমেইল বা পাসওয়ার্ড সঠিক নয়।',
  'auth/user-not-found': 'ইমেইল বা পাসওয়ার্ড সঠিক নয়।',
  'auth/weak-password': 'আরও শক্তিশালী পাসওয়ার্ড দিন। কমপক্ষে ১০ অক্ষর ব্যবহার করুন।',
  'auth/missing-password': 'পাসওয়ার্ড দিন।',
  'auth/missing-email': 'ইমেইল ঠিকানা দিন।',
  'auth/user-disabled': 'এই অ্যাকাউন্টটি বন্ধ আছে। প্রকল্পের মালিকের সঙ্গে যোগাযোগ করুন।',
  'auth/too-many-requests': 'অনেকবার চেষ্টা হয়েছে। এক মিনিট অপেক্ষা করে আবার চেষ্টা করুন।',
  'auth/quota-exceeded':
    'এই প্রকল্পের দৈনিক যাচাইকরণ-ইমেইলের সীমা শেষ হয়েছে। কিছু পরে আবার চেষ্টা করুন।',
  'auth/network-request-failed': 'Firebase-এ পৌঁছানো যাচ্ছে না। সংযোগ দেখে আবার চেষ্টা করুন।',
  'auth/operation-not-allowed': 'Firebase প্রকল্পে ইমেইল/পাসওয়ার্ড সাইন ইন চালু নেই।',
  'auth/invalid-api-key': 'এই বিল্ডের Firebase API key সঠিক নয়। প্রকল্পের মান দিয়ে ফ্রন্টএন্ড আবার বিল্ড করুন।',
  'auth/api-key-not-valid': 'এই বিল্ডের Firebase API key সঠিক নয়। প্রকল্পের মান দিয়ে ফ্রন্টএন্ড আবার বিল্ড করুন।',
  'auth/unauthorized-domain':
    'এই ওয়েব ঠিকানা Firebase-এ অনুমোদিত নয়। Firebase Console → Authentication → Settings → Authorized domains-এ যোগ করুন।',
  'auth/expired-action-code': 'যাচাইকরণ লিংকটির সময় শেষ। নতুন একটি পাঠান।',
  'auth/invalid-action-code': 'যাচাইকরণ লিংকটি সঠিক নয়। নতুন একটি পাঠান।',
  'auth/user-token-expired': 'সেশনের সময় শেষ। আবার সাইন ইন করুন।',
  'auth/internal-error': 'Firebase অনুরোধটি শেষ করতে পারেনি। একটু পরে আবার চেষ্টা করুন।',
};

/** A human-readable message for a Firebase error code. */
export function firebaseErrorMessage(err) {
  const code = typeof err?.code === 'string' ? err.code : '';
  return FIREBASE_MESSAGES[code] ?? 'Firebase could not complete that request. Try again.';
}

/**
 * The same message in the interface language. `bilingual` is the app's
 * `bilingual(english, bangla)` helper; an English-only code falls back to the
 * English map so a new Firebase code can never show a raw SDK message.
 */
export function firebaseErrorText(err, bilingual) {
  const code = typeof err?.code === 'string' ? err.code : '';
  const english = FIREBASE_MESSAGES[code];
  const bangla = FIREBASE_MESSAGES_BN[code];
  if (english && bangla && typeof bilingual === 'function') return bilingual(english, bangla);
  return firebaseErrorMessage(err);
}

export default firebaseErrorMessage;

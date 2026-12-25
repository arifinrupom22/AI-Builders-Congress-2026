/**
 * Settings feedback email through Web3Forms.
 *
 * Web3Forms expects the submit call to come from the browser, not from the
 * server. The access key is public by design and is inlined at build time from
 * VITE_WEB3FORMS_ACCESS_KEY. The feedback row is still saved by our own API
 * first; this module only sends the email copy to the owner's inbox.
 */
export const WEB3FORMS_ENDPOINT = 'https://api.web3forms.com/submit';

const FIELD_LABELS = [
  ['role', 'Role / course'],
  ['device', 'Device / browser'],
  ['uploadWorked', 'Upload worked'],
  ['groundedAnswer', 'Grounded answer correct'],
  ['citationOpened', 'Citation opened the right page'],
  ['banglaWorked', 'Bangla or Banglish worked'],
  ['refusalHonest', 'Unsupported question refused honestly'],
  ['quizPersisted', 'Quiz survived a reload'],
  ['mobileUsable', 'Mobile layout usable'],
  ['timeToFirstAnswerSec', 'Time to first useful answer (seconds)'],
  ['wouldUseAgain', 'Would use again / pay'],
  ['topComplaint', 'Top complaint'],
  ['note', 'Note'],
];

const VALUE_LABELS = {
  yes: 'Yes',
  partly: 'Partly',
  no: 'No',
  maybe: 'Maybe',
  not_tested: 'Not tried',
  not_answered: 'Not answered',
};

function displayValue(value) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'string' && VALUE_LABELS[value]) return VALUE_LABELS[value];
  return String(value);
}

/** Build the plain-text email body sent to the LearnSphere feedback inbox. */
export function buildFeedbackMessage({ row, reporter }) {
  const name = reporter?.name || 'Unknown user';
  const email = reporter?.email || 'No email (local profile)';
  const lines = [
    'New LearnSphere AI feedback',
    '',
    `User name: ${name}`,
    `User Gmail: ${email}`,
    `Profile / account id: ${row.learnerId || '—'}`,
    `Feedback id: ${row.id || '—'}`,
    `Submitted at: ${row.createdAt || '—'}`,
    '',
    'Selected options and written notes:',
  ];
  for (const [key, label] of FIELD_LABELS) {
    if (row[key] === undefined) continue;
    lines.push(`${label}: ${displayValue(row[key])}`);
  }
  return lines.join('\n');
}

/** Read the public Web3Forms access key from the Vite build environment. */
export function web3FormsAccessKey() {
  return String(import.meta.env?.VITE_WEB3FORMS_ACCESS_KEY ?? '').trim();
}

/**
 * Send one feedback email through Web3Forms from the browser.
 * Returns { sent, configured, reason?, message? } and never throws.
 */
export async function sendFeedbackToWeb3Forms({
  accessKey,
  row,
  reporter,
  fetchImpl = fetch,
  timeoutMs = 15000,
}) {
  const key = String(accessKey ?? '').trim();
  if (!key) {
    return { sent: false, configured: false, reason: 'not_configured' };
  }

  const name = reporter?.name || 'Unknown user';
  const email = reporter?.email || '';
  const body = {
    access_key: key,
    subject: `LearnSphere feedback from ${name}${email ? ` (${email})` : ''}`,
    from_name: 'LearnSphere AI',
    message: buildFeedbackMessage({ row, reporter }),
  };
  if (email) body.email = email;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(WEB3FORMS_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data?.success === true) {
      return { sent: true, configured: true };
    }
    return {
      sent: false,
      configured: true,
      reason: 'send_failed',
      message: data?.message || `Web3Forms answered ${response.status}.`,
    };
  } catch (err) {
    return {
      sent: false,
      configured: true,
      reason: 'send_failed',
      message: err?.message || 'Email delivery failed.',
    };
  } finally {
    clearTimeout(timer);
  }
}

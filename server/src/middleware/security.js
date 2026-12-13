/**
 * Transport-level security middleware.
 *
 * CORS is an explicit allowlist and never a wildcard. In production the SPA is
 * served by this same Express app, so cross-origin access is not needed at all
 * and any other Origin is refused. In development the Vite dev server origin is
 * allowed so the API can be called directly while debugging.
 */
import AppError from '../errors.js';

export function buildAllowedOrigins({ env, port, corsAllowedOrigins = [] }) {
  if (env === 'production') return corsAllowedOrigins;
  const dev = new Set([
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:4173',
    'http://127.0.0.1:4173',
    `http://localhost:${port}`,
    `http://127.0.0.1:${port}`,
  ]);
  return [...dev];
}

/**
 * Is this Origin the same host the request was sent to?
 *
 * Same-origin requests are not CORS requests, and must never be checked against
 * the cross-origin allowlist. Browsers send `Origin` even for module scripts and
 * stylesheets (Vite emits `<script type="module">` and `crossorigin` stylesheet
 * links), so rejecting every Origin rejected the production build's own JS and
 * CSS: the SPA loaded unstyled and never mounted.
 */
function isSameOrigin(req, origin) {
  try {
    const host = req.headers.host;
    return Boolean(host) && new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function corsGuard(allowedOrigins) {
  const allowed = new Set(allowedOrigins);
  return (req, res, next) => {
    const origin = req.headers.origin;
    if (!origin) return next(); // same-origin, curl, server-to-server
    if (isSameOrigin(req, origin)) return next(); // own assets and own API
    if (!allowed.has(origin)) {
      return next(
        new AppError('This origin is not allowed to call the LearnSphere AI API.', {
          status: 403,
          code: 'origin_not_allowed',
          expose: true,
        }),
      );
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    // Needed so a signed-in account's HttpOnly session cookie can travel to an
    // explicitly allowed origin. It is never combined with a wildcard.
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    // `Authorization` must be listed: the cross-origin development client sends
    // a Firebase bearer token. Without it the browser's preflight blocks every
    // signed-in call before the server ever sees the request.
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-Learner-Id, X-CSRF-Token, X-Request-Id',
    );
    res.setHeader('Access-Control-Max-Age', '600');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    return next();
  };
}

/**
 * Response headers. No nonce-based CSP is set for the API; the SPA's headers are
 * applied to the static handler in app.js.
 */
export function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  // The AI Teacher's Speak button uses the browser's own speech recognition,
  // which needs the microphone. `microphone=()` refused it for the whole page,
  // so the browser never asked and the recognizer failed with a generic error
  // that looked like a dead button. `(self)` allows only this origin; camera and
  // geolocation stay closed.
  res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=(self)');
  // Ask browsers to stay on HTTPS for a year once they have seen the site over
  // HTTPS. It is sent only for a connection that really was HTTPS (directly, or
  // through a proxy that says so); over plain HTTP the header is ignored by
  // browsers anyway, and sending it there would make local development noisy.
  if (req.secure === true || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  // API responses must never be cached by a shared proxy: they can contain a
  // student's own material.
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
}

export default { corsGuard, securityHeaders, buildAllowedOrigins };

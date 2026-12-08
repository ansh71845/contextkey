import assert from 'node:assert/strict';

const configuredUrl = process.env.CONTEXTKEY_PREVIEW_URL;
assert.ok(configuredUrl, 'CONTEXTKEY_PREVIEW_URL must point to the Vercel branch preview');

const baseUrl = new URL(configuredUrl);
assert.equal(baseUrl.protocol, 'https:', 'the preview must use HTTPS');
assert.ok(baseUrl.hostname.toLowerCase().endsWith('.vercel.app'), 'the preview URL must be a Vercel host');
assert.equal(baseUrl.pathname, '/', 'the preview URL must be an origin, not a nested path');

const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function requestRoute(path, expectedStatus, retries = 24) {
  const url = new URL(path, baseUrl);
  let lastFailure = 'no response';
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      const response = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        cache: 'no-store',
        signal: AbortSignal.timeout(15000)
      });
      const body = await response.text();
      if (response.status === expectedStatus) return { response, body };
      lastFailure = `HTTP ${response.status} (expected ${expectedStatus})`;
    } catch (error) {
      lastFailure = error?.message || String(error);
    }
    if (attempt < retries) await pause(5000);
  }
  throw new Error(`Preview route ${url} did not return HTTP ${expectedStatus}: ${lastFailure}`);
}

function verifyCommonHeaders(response, route) {
  const headers = response.headers;
  const cacheControl = headers.get('cache-control') || '';
  assert.match(cacheControl, /max-age=0/i, `${route}: Cache-Control must require revalidation`);
  assert.match(cacheControl, /must-revalidate/i, `${route}: Cache-Control must require revalidation`);
  assert.equal(headers.get('x-content-type-options'), 'nosniff', `${route}: missing nosniff`);
  assert.equal(headers.get('x-frame-options'), 'DENY', `${route}: framing must be denied`);
  assert.equal(headers.get('referrer-policy'), 'no-referrer', `${route}: unexpected referrer policy`);
  assert.equal(
    headers.get('permissions-policy'),
    'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    `${route}: unexpected Permissions-Policy`
  );

  const hsts = headers.get('strict-transport-security') || '';
  assert.match(hsts, /max-age=31536000/i, `${route}: missing one-year HSTS`);
  assert.doesNotMatch(hsts, /includesubdomains|preload/i,
    `${route}: do not apply HSTS to unspecified subdomains`);

  const csp = headers.get('content-security-policy') || '';
  assert.ok(csp, `${route}: missing Content-Security-Policy response header`);
  for (const directive of [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'"
  ]) {
    assert.ok(csp.includes(directive), `${route}: CSP is missing ${directive}`);
  }
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/i,
    `${route}: unsafe script or style policy found`);
}

const home = await requestRoute('/', 200);
verifyCommonHeaders(home.response, '/');
assert.match(home.body, /ContextKey/, 'home route must serve the ContextKey app');

const serviceWorker = await requestRoute('/sw.js', 200);
verifyCommonHeaders(serviceWorker.response, '/sw.js');
assert.equal(serviceWorker.response.headers.get('service-worker-allowed'), '/',
  '/sw.js must explicitly permit root scope');
assert.match(serviceWorker.body, /contextkey-shell-v11/,
  '/sw.js must serve the expected service-worker shell');

const notFound = await requestRoute('/__contextkey_header_audit_404__', 404);
verifyCommonHeaders(notFound.response, '404 route');
assert.match(notFound.body, /PAGE NOT FOUND/i, 'unknown paths must serve the custom 404 page');

process.stdout.write('Vercel live-header checks passed: home, service worker, 404, CSP, cache revalidation, HSTS, and browser security headers.\\n');

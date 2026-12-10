/**
 * App Store Connect authentication and webhook signature helpers.
 * Both use only Node's built-in `crypto` module, so there are no extra
 * dependencies to bundle into the Forge function.
 *
 * Reference: docs/apple-asc-reference.md §1.6 (signatures) and §4 (JWT).
 */
import crypto from 'node:crypto';

/** base64url-encodes a JSON object (the JWT header/payload format). */
const b64url = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');

/**
 * Creates a short-lived App Store Connect API token (JWT signed with ES256).
 *
 * @param {object} creds
 * @param {string} creds.keyId     Key ID shown next to the API key in App Store Connect
 * @param {string} creds.issuerId  Issuer ID (team keys). Leave empty for individual keys.
 * @param {string} creds.privateKey contents of the .p8 file (PKCS#8 PEM)
 * @param {number} [ttlSeconds]    token lifetime; Apple rejects anything over 20 minutes
 * @returns {string} JWT to send as `Authorization: Bearer <token>`
 */
export function createAscToken({ keyId, issuerId, privateKey }, ttlSeconds = 19 * 60) {
  if (!keyId || !privateKey) throw new Error('App Store Connect key ID and private key are required');
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'ES256', kid: keyId, typ: 'JWT' };
  // Team keys identify themselves with `iss`; individual keys use `sub: "user"` instead.
  const identity = issuerId ? { iss: issuerId } : { sub: 'user' };
  const payload = { ...identity, iat: now, exp: now + Math.min(ttlSeconds, 20 * 60), aud: 'appstoreconnect-v1' };
  const signingInput = `${b64url(header)}.${b64url(payload)}`;
  // JWS requires the raw 64-byte R||S signature, not Node's default DER encoding.
  const signature = crypto.sign('sha256', Buffer.from(signingInput), {
    key: crypto.createPrivateKey(normalizePem(privateKey)),
    dsaEncoding: 'ieee-p1363'
  });
  return `${signingInput}.${signature.toString('base64url')}`;
}

/**
 * People often paste a .p8 key with its line breaks squashed into spaces or
 * with escaped "\n". This rebuilds a valid PEM so `createPrivateKey` accepts it.
 */
export function normalizePem(pem) {
  const text = String(pem).replace(/\\n/g, '\n').trim();
  const match = text.match(/-----BEGIN PRIVATE KEY-----([\s\S]*?)-----END PRIVATE KEY-----/);
  if (!match) return text;
  const body = match[1].replace(/\s+/g, '');
  const lines = body.match(/.{1,64}/g) || [];
  return `-----BEGIN PRIVATE KEY-----\n${lines.join('\n')}\n-----END PRIVATE KEY-----\n`;
}

/**
 * Verifies the `x-apple-signature: hmacsha256=<hex>` header Apple sends with
 * every webhook delivery. The HMAC must be computed over the raw body exactly
 * as received (before JSON parsing).
 *
 * @returns {boolean} true when the signature matches the shared secret
 */
export function verifyAppleSignature(rawBody, headerValue, secret) {
  if (!headerValue || !secret) return false;
  const [scheme, sig] = String(headerValue).trim().split('=', 2);
  if (scheme.toLowerCase() !== 'hmacsha256' || !sig || !/^[0-9a-f]+$/i.test(sig)) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody ?? '').digest('hex');
  const a = Buffer.from(sig.toLowerCase(), 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Produces the header value Apple would send; used by sample mode and tests. */
export function signLikeApple(rawBody, secret) {
  return `hmacsha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}

const crypto = require('crypto');

function base64urlJson(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}

function safeJsonParse(s) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

function signJwt(payload, secret, opts = {}) {
  const now = Math.floor(Date.now() / 1000);
  const expiresIn = Number(opts.expiresInSeconds || opts.expiresInSec || 0) || 0;
  const header = { alg: 'HS256', typ: 'JWT' };
  const body = { iat: now, ...(payload || {}) };
  if (expiresIn > 0) body.exp = now + expiresIn;

  const encodedHeader = base64urlJson(header);
  const encodedPayload = base64urlJson(body);
  const data = `${encodedHeader}.${encodedPayload}`;
  const sig = crypto.createHmac('sha256', String(secret || '')).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyJwt(token, secret) {
  if (!token || typeof token !== 'string') throw new Error('invalid_token');
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('invalid_token');
  const [h, p, s] = parts;
  if (!h || !p || !s) throw new Error('invalid_token');

  const data = `${h}.${p}`;
  const expected = crypto.createHmac('sha256', String(secret || '')).update(data).digest('base64url');
  const a = Buffer.from(expected);
  const b = Buffer.from(s);
  const ok = a.length === b.length && crypto.timingSafeEqual(a, b);
  if (!ok) throw new Error('invalid_signature');

  const payload = safeJsonParse(Buffer.from(p, 'base64url').toString('utf8'));
  if (!payload || typeof payload !== 'object') throw new Error('invalid_payload');

  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp === 'number' && now >= payload.exp) throw new Error('token_expired');
  return payload;
}

module.exports = {
  signJwt,
  verifyJwt,
};

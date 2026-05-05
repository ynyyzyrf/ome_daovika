function safeJsonParse(str) {
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}

function decodeJwtPayload(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const payload = parts[1];
  if (!payload) return null;
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + (4 - (base64.length % 4)) % 4, '=');
    const json = Buffer.from(padded, 'base64').toString('utf8');
    return safeJsonParse(json);
  } catch {
    return null;
  }
}

function getRequestUsername(req) {
  const normalize = (v) => {
    if (typeof v !== 'string') return null;
    const cleaned = v.replace(/[\u0000-\u001F\u007F]/g, '').trim();
    return cleaned ? cleaned : null;
  };
  const h = req.headers || {};
  const x = h['x-username'];
  const fromHeader = Array.isArray(x) ? x[0] : x;
  {
    const n = normalize(fromHeader);
    if (n) return n;
  }

  const rawCookieUser = req.cookies?.session_user;
  if (rawCookieUser) {
    const user = typeof rawCookieUser === 'string' ? safeJsonParse(rawCookieUser) : null;
    const name = user?.preferred_username || user?.name || user?.email || null;
    {
      const n = normalize(name);
      if (n) return n;
    }
  }

  const auth = h['authorization'];
  const authStr = Array.isArray(auth) ? auth[0] : auth;
  if (typeof authStr === 'string' && authStr.toLowerCase().startsWith('bearer ')) {
    const token = authStr.slice(7).trim();
    const payload = decodeJwtPayload(token);
    const name = payload?.preferred_username || payload?.name || payload?.email || payload?.sub || null;
    {
      const n = normalize(name);
      if (n) return n;
    }
  }

  return null;
}

module.exports = {
  getRequestUsername,
};

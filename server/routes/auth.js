const express = require('express');
const { signJwt } = require('../utils/jwt');

const router = express.Router();

function truthy(v) {
  if (v === true) return true;
  const s = String(v || '').trim().toLowerCase();
  return s === '1' || s === 'true' || s === 'yes' || s === 'on';
}

router.post('/dev/admin_login', async (req, res) => {
  const enabled = process.env.DEV_ADMIN_LOGIN_ENABLED == null
    ? String(process.env.NODE_ENV || '').toLowerCase() === 'development'
    : truthy(process.env.DEV_ADMIN_LOGIN_ENABLED);
  if (!enabled) return res.status(404).json({ code: 'dev_admin_login_disabled', message: 'dev admin login disabled' });

  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '').trim();
  if (username !== 'admin' || password !== 'admin') {
    return res.status(401).json({ code: 'invalid_credentials', message: '帳號或密碼錯誤' });
  }

  const jwtSecret = process.env.LOCAL_JWT_SECRET || process.env.JWT_SECRET || process.env.COOKIE_SECRET || 'dev-local-jwt-secret';
  const expiresInSeconds = Number(process.env.LOCAL_JWT_EXPIRES_IN_SECONDS || 8 * 60 * 60);
  const token = signJwt({ sub: 'admin', preferred_username: 'admin' }, jwtSecret, { expiresInSeconds });
  return res.json({ access_token: token });
});

router.post('/dev/password_login', async (req, res) => {
  const enabled = process.env.DEV_PASSWORD_LOGIN_ENABLED == null
    ? (process.env.DEV_ADMIN_LOGIN_ENABLED == null
      ? String(process.env.NODE_ENV || '').toLowerCase() === 'development'
      : truthy(process.env.DEV_ADMIN_LOGIN_ENABLED))
    : truthy(process.env.DEV_PASSWORD_LOGIN_ENABLED);
  if (!enabled) return res.status(404).json({ code: 'dev_password_login_disabled', message: 'dev password login disabled' });

  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '').trim();
  const ok = (username === password) && (username === 'admin' || username === 'user' || username === 'user2');
  if (!ok) return res.status(401).json({ code: 'invalid_credentials', message: '帳號或密碼錯誤' });

  const jwtSecret = process.env.LOCAL_JWT_SECRET || process.env.JWT_SECRET || process.env.COOKIE_SECRET || 'dev-local-jwt-secret';
  const expiresInSeconds = Number(process.env.LOCAL_JWT_EXPIRES_IN_SECONDS || 8 * 60 * 60);
  const token = signJwt({ sub: username, preferred_username: username }, jwtSecret, { expiresInSeconds });
  return res.json({ access_token: token });
});

module.exports = router;

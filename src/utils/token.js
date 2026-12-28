const jwt = require('jsonwebtoken');

const COOKIE_NAME = 'token';
const TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

function signToken(userId) {
  return jwt.sign({ userId: String(userId) }, process.env.JWT_SECRET, {
    expiresIn: TOKEN_TTL_SECONDS,
  });
}

/** Returns the userId, or null if the token is missing/invalid/expired. */
function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    return decoded?.userId ? String(decoded.userId) : null;
  } catch {
    return null;
  }
}

function cookieOptions() {
  return {
    httpOnly: true, // not readable from page JavaScript
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: TOKEN_TTL_SECONDS * 1000,
    path: '/',
  };
}

/**
 * Token sources, in order: auth cookie, then "Authorization: Bearer <token>".
 * Tokens in URL query strings are deliberately NOT accepted: URLs end up in
 * access logs, proxies and browser history.
 */
function extractToken({ cookies = {}, authorization } = {}) {
  if (cookies[COOKIE_NAME]) return cookies[COOKIE_NAME];
  if (typeof authorization === 'string' && authorization.startsWith('Bearer ')) {
    return authorization.slice(7).trim();
  }
  return null;
}

module.exports = { COOKIE_NAME, signToken, verifyToken, cookieOptions, extractToken };

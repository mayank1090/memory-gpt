const { rateLimit } = require('express-rate-limit');

// Protects the free-tier Gemini/Pinecone quotas on a public deployment.
// Limits can be tuned with env vars; they are off under Jest (NODE_ENV=test).
const isTest = process.env.NODE_ENV === 'test';
const num = (name, fallback) => Number(process.env[name]) || fallback;

function limiter({ windowMs, limit, message, keyGenerator }) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: () => isTest,
    ...(keyGenerator && { keyGenerator }),
    handler: (req, res) => {
      res.status(429).json({ error: { message, code: 'RATE_LIMITED' } });
    },
  });
}

// Login/register: per IP, to slow down password guessing and signup spam.
const authLimiter = limiter({
  windowMs: 15 * 60 * 1000,
  limit: num('RATE_LIMIT_AUTH_PER_15MIN', 20),
  message: 'Too many attempts. Please wait a few minutes and try again.',
});

// Sending messages: per logged-in user (runs after authMiddleware).
const byUser = (req) => String(req.user._id);
const messageBurstLimiter = limiter({
  windowMs: 60 * 1000,
  limit: num('RATE_LIMIT_MESSAGES_PER_MIN', 10),
  message: 'You are sending messages too quickly. Please wait a moment.',
  keyGenerator: byUser,
});
const messageDailyLimiter = limiter({
  windowMs: 24 * 60 * 60 * 1000,
  limit: num('RATE_LIMIT_MESSAGES_PER_DAY', 100),
  message: 'Daily message limit reached for this demo. Please come back tomorrow.',
  keyGenerator: byUser,
});

module.exports = { authLimiter, messageLimiters: [messageBurstLimiter, messageDailyLimiter] };

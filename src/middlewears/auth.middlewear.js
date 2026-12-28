const User = require('../models/auth.model');
const AppError = require('../utils/AppError');
const { extractToken, verifyToken } = require('../utils/token');

async function authMiddleware(req, res, next) {
  const token = extractToken({
    cookies: req.cookies,
    authorization: req.headers.authorization,
  });
  const userId = verifyToken(token);
  if (!userId) {
    throw AppError.unauthorized();
  }

  const user = await User.findById(userId);
  if (!user) {
    throw AppError.unauthorized();
  }

  req.user = user;
  next();
}

module.exports = authMiddleware;

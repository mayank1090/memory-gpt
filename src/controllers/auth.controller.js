const bcrypt = require('bcrypt');
const UserModel = require('../models/auth.model');
const AppError = require('../utils/AppError');
const { requireString, requireEmail } = require('../utils/validate');
const { COOKIE_NAME, signToken, cookieOptions } = require('../utils/token');

function setAuthCookie(res, userId) {
  res.cookie(COOKIE_NAME, signToken(userId), cookieOptions());
}

async function registerUser(req, res) {
  const body = req.body || {};
  const email = requireEmail(body.email);
  const firstName = requireString(body.fullName?.firstName, 'fullName.firstName', { max: 50 });
  const lastName = requireString(body.fullName?.lastName, 'fullName.lastName', { max: 50 });
  const password = requireString(body.password, 'password', { min: 6, max: 128, trim: false });

  const exists = await UserModel.exists({ email });
  if (exists) {
    throw AppError.conflict('User already exists');
  }

  const user = await UserModel.create({
    email,
    fullName: { firstName, lastName },
    password: await bcrypt.hash(password, 10),
  });

  setAuthCookie(res, user._id);
  res.status(201).json({ message: 'User registered successfully', user: user.toPublic() });
}

async function loginUser(req, res) {
  const body = req.body || {};
  const email = requireEmail(body.email);
  const password = requireString(body.password, 'password', { trim: false, max: 128 });

  const user = await UserModel.findOne({ email });
  const ok = user ? await bcrypt.compare(password, user.password) : false;
  if (!ok) {
    throw AppError.unauthorized('Invalid email or password');
  }

  // The token lives only in an httpOnly cookie; it is not returned in the body.
  setAuthCookie(res, user._id);
  res.status(200).json({ message: 'Login successful', user: user.toPublic() });
}

function logoutUser(req, res) {
  const { maxAge, ...opts } = cookieOptions();
  res.clearCookie(COOKIE_NAME, opts);
  res.status(204).end();
}

function getMe(req, res) {
  res.status(200).json({ user: req.user.toPublic() });
}

module.exports = { registerUser, loginUser, logoutUser, getMe };

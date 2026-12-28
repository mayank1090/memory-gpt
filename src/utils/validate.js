const mongoose = require('mongoose');
const AppError = require('./AppError');

function requireString(value, field, { min = 1, max = 10000, trim = true } = {}) {
  if (typeof value !== 'string') {
    throw AppError.badRequest(`${field} is required`, 'VALIDATION_ERROR');
  }
  const v = trim ? value.trim() : value;
  if (v.length < min) {
    throw AppError.badRequest(
      min <= 1 ? `${field} is required` : `${field} must be at least ${min} characters`,
      'VALIDATION_ERROR'
    );
  }
  if (v.length > max) {
    throw AppError.badRequest(`${field} must be at most ${max} characters`, 'VALIDATION_ERROR');
  }
  return v;
}

function requireEmail(value) {
  const email = requireString(value, 'email', { max: 254 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw AppError.badRequest('email is invalid', 'VALIDATION_ERROR');
  }
  return email;
}

/** A malformed id can never match a document, so it is a 404, not a 400/500. */
function requireObjectId(value, notFoundMessage = 'Not found') {
  if (typeof value !== 'string' || !mongoose.isValidObjectId(value) || !/^[a-f\d]{24}$/i.test(value)) {
    throw AppError.notFound(notFoundMessage);
  }
  return value;
}

function parsePagination(query, { defaultLimit = 20, maxLimit = 100 } = {}) {
  const page = Number.parseInt(query.page ?? '1', 10);
  const limit = Number.parseInt(query.limit ?? String(defaultLimit), 10);
  if (!Number.isInteger(page) || page < 1) {
    throw AppError.badRequest('page must be a positive integer', 'VALIDATION_ERROR');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > maxLimit) {
    throw AppError.badRequest(`limit must be between 1 and ${maxLimit}`, 'VALIDATION_ERROR');
  }
  return { page, limit, skip: (page - 1) * limit };
}

module.exports = { requireString, requireEmail, requireObjectId, parsePagination };

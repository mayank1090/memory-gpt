const AppError = require('../utils/AppError');

function notFound(req, res, next) {
  next(AppError.notFound(`Route not found: ${req.method} ${req.path}`));
}

/**
 * Central error handler. Express 5 forwards rejected promises from async
 * handlers here automatically, so controllers can simply `throw`.
 *
 * Clients get { error: { message, code } } and never a stack trace.
 */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  const { status, message, code } = toHttpError(err);

  if (status >= 500) {
    // Server-side only. Log the error itself, never the request body/headers
    // (they can contain passwords, tokens or message content).
    console.error(`[error] ${req.method} ${req.path} -> ${status}:`, err);
  }

  if (res.headersSent) {
    return res.end();
  }
  res.status(status).json({ error: { message, code } });
}

function toHttpError(err) {
  if (err instanceof AppError) {
    return { status: err.status, message: err.message, code: err.code };
  }
  // Malformed JSON body
  if (err?.type === 'entity.parse.failed') {
    return { status: 400, message: 'Request body is not valid JSON', code: 'INVALID_JSON' };
  }
  if (err?.type === 'entity.too.large') {
    return { status: 413, message: 'Request body is too large', code: 'PAYLOAD_TOO_LARGE' };
  }
  // Mongoose: bad ObjectId in a query -> the document can't exist
  if (err?.name === 'CastError') {
    return { status: 404, message: 'Not found', code: 'NOT_FOUND' };
  }
  if (err?.name === 'ValidationError') {
    const first = Object.values(err.errors || {})[0];
    return { status: 400, message: first?.message || 'Validation failed', code: 'VALIDATION_ERROR' };
  }
  // Mongo duplicate key
  if (err?.code === 11000) {
    return { status: 409, message: 'Resource already exists', code: 'CONFLICT' };
  }
  return { status: 500, message: 'Internal server error', code: 'INTERNAL_ERROR' };
}

module.exports = { notFound, errorHandler, toHttpError };

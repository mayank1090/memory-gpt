/**
 * An error that is safe to show to the client.
 * Anything that is NOT an AppError is treated as an internal error and the
 * client only ever sees a generic "Internal server error".
 */
class AppError extends Error {
  constructor(status, message, code) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code || defaultCode(status);
  }

  static badRequest(message, code = 'BAD_REQUEST') {
    return new AppError(400, message, code);
  }

  static unauthorized(message = 'Unauthorized') {
    return new AppError(401, message, 'UNAUTHORIZED');
  }

  static notFound(message = 'Not found') {
    return new AppError(404, message, 'NOT_FOUND');
  }

  static conflict(message) {
    return new AppError(409, message, 'CONFLICT');
  }
}

function defaultCode(status) {
  if (status === 400) return 'BAD_REQUEST';
  if (status === 401) return 'UNAUTHORIZED';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'CONFLICT';
  if (status === 502) return 'UPSTREAM_ERROR';
  if (status === 504) return 'UPSTREAM_TIMEOUT';
  return 'ERROR';
}

module.exports = AppError;

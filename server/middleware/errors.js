const STATUS_CODES = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  402: 'PAYMENT_REQUIRED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'UNPROCESSABLE_ENTITY',
  429: 'RATE_LIMITED',
  500: 'INTERNAL_ERROR'
};

export function notFound(_req, _res, next) {
  next(Object.assign(new Error('Route not found'), { status: 404, code: 'NOT_FOUND' }));
}

export function errorHandler(err, _req, res, _next) {
  const isSyntax = err instanceof SyntaxError && err.status === 400 && 'body' in err;
  const status = isSyntax ? 400 : (err.status || err.statusCode || 500);
  const code = isSyntax ? 'INVALID_JSON' : (err.code || STATUS_CODES[status] || 'ERROR');
  const message = isSyntax ? 'Malformed JSON request body' : (status >= 500 ? 'Internal server error' : err.message);
  if (status >= 500) console.error(err);
  const payload = { error: { code, message } };
  if (err.details !== undefined && status < 500) payload.error.details = err.details;
  res.status(status).json(payload);
}

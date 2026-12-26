export function fail(message, status = 400, code = undefined, details = undefined) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  if (details !== undefined) err.details = details;
  throw err;
}

export const coord = (lat, lng) =>
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

export const label = v => typeof v === 'string' && v.trim().length > 0 && v.length <= 120;

export const text = (v, max = 500) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

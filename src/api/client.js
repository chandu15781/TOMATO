let tokenPromise = null;
let cachedToken = null;

export async function getAuthToken() {
  if (cachedToken) return cachedToken;
  if (!tokenPromise) {
    tokenPromise = fetch('/api/auth/demo-token', { method: 'POST' })
      .then(async res => {
        if (!res.ok) return null;
        const data = await res.json();
        cachedToken = data.token || null;
        return cachedToken;
      })
      .catch(() => null)
      .finally(() => { tokenPromise = null; });
  }
  return tokenPromise;
}

export async function authEventSource(path) {
  const token = await getAuthToken();
  const sep = path.includes('?') ? '&' : '?';
  return new EventSource('/api' + path + (token ? `${sep}token=${encodeURIComponent(token)}` : ''));
}

export async function api(path, options = {}) {
  const token = await getAuthToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...options.headers
  };
  const res = await fetch('/api' + path, { ...options, headers });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || 'Request failed');
  return data;
}

export const post = (path, body, headers = {}) =>
  api(path, { method: 'POST', body: JSON.stringify(body), headers });

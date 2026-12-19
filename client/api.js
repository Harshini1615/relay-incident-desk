export const hosted = import.meta.env.VITE_RELAY_HOSTED === '1';

export async function request(path = '', body, signal, { idempotencyKey } = {}) {
  const url = hosted ? '/api/relay?path=' + encodeURIComponent(path) : '/api/incidents' + path;
  const response = await fetch(url, {
    signal,
    cache: 'no-store',
    credentials: 'same-origin',
    method: body ? 'POST' : 'GET',
    headers: {
      ...(hosted && { 'X-Relay-Client': '1' }),
      ...(body && { 'Content-Type': 'application/json' }),
      ...(idempotencyKey && { 'Idempotency-Key': idempotencyKey }),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.headers.get('X-Relay-Restarted')) {
    window.dispatchEvent(new Event('relay-restarted'));
  }
  if (!response.headers.get('Content-Type')?.includes('application/json')) {
    throw new Error('The demo could not start. Please retry in a moment.');
  }
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error || 'Could not load the incident.');
    error.status = response.status;
    throw error;
  }
  return result;
}

export function when(iso) {
  return new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function toggle(items, item) {
  return items.includes(item) ? items.filter((id) => id !== item) : [...items, item];
}

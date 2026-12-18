export async function request(path = '', body, signal, { idempotencyKey } = {}) {
  const response = await fetch('/api/incidents' + path, {
    signal,
    ...(body
      ? {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(idempotencyKey && { 'Idempotency-Key': idempotencyKey }),
          },
          body: JSON.stringify(body),
        }
      : {}),
  });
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

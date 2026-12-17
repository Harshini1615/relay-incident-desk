import { randomBytes } from 'node:crypto';
import { phases, services } from '../shared/model.js';

export class Problem extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requireValue(condition, message) {
  if (!condition) throw new Problem(400, message);
}

function clean(value, label, min, max) {
  requireValue(typeof value === 'string', label + ' is required.');
  const trimmed = value.trim();
  requireValue(
    trimmed.length >= min && trimmed.length <= max,
    label + ' must be ' + min + '–' + max + ' characters.',
  );
  return trimmed;
}

function readFields(body, allowed) {
  requireValue(body && typeof body === 'object' && !Array.isArray(body), 'Expected a JSON object.');
  requireValue(
    Object.keys(body).every((key) => allowed.includes(key)),
    'Unexpected field.',
  );
  const owner = clean(body.owner, 'Owner', 2, 50);
  const note = clean(body.note, 'Note', 5, 500);
  const { failures } = body;
  requireValue(
    Array.isArray(failures) &&
      failures.length <= services.length &&
      failures.every((id) => services.some((service) => service.id === id)) &&
      new Set(failures).size === failures.length,
    'Choose distinct, known services.',
  );
  return { owner, note, failures };
}

export function createIncident(body, time = new Date().toISOString()) {
  const fields = readFields(body, ['title', 'owner', 'failures', 'note']);
  const title = clean(body.title, 'Title', 5, 90);
  requireValue(fields.failures.length, 'Select at least one failed service.');
  const event = { ...fields, phase: 'Investigating', time };
  return {
    id: 'INC-' + randomBytes(4).toString('hex').toUpperCase(),
    title,
    owner: event.owner,
    failures: event.failures,
    phase: event.phase,
    version: 1,
    createdAt: time,
    updatedAt: time,
    events: [event],
  };
}

export function nextEvent(current, body, time = new Date().toISOString()) {
  const fields = readFields(body, ['owner', 'failures', 'note', 'phase', 'version']);
  const { version, phase } = body;
  requireValue(Number.isSafeInteger(version) && version > 0, 'Invalid version.');
  if (version !== current.version) throw conflict();
  if (current.phase === 'Resolved') throw new Problem(409, 'Resolved incidents are read-only.');
  requireValue(phases.includes(phase), 'Unknown incident phase.');
  const active = phase === 'Investigating' || phase === 'Mitigating';
  requireValue(
    active ? fields.failures.length > 0 : fields.failures.length === 0,
    active
      ? 'When every service is back, switch to Monitoring.'
      : 'Clear all failures before monitoring or resolving.',
  );
  if (phase === 'Resolved') {
    requireValue(current.phase === 'Monitoring', 'Monitor the recovery before resolving.');
  }
  return { ...fields, time, phase };
}

export const conflict = () =>
  new Problem(409, 'This incident changed. Reload it to see the latest update.');

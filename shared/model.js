// Each row is a passenger action. A row is blocked if ANY dependency has failed.
// Rates describe synthetic attempts per hour, not people or observed outages.
export const services = [
  { id: 'search', name: 'Route search', role: 'Finds buses between two stops.' },
  { id: 'seats', name: 'Seat inventory', role: 'Places a hold or releases a seat.' },
  { id: 'pay', name: 'Payments', role: 'Collects a fare or issues a refund.' },
  { id: 'store', name: 'Ticket store', role: 'Reads and writes confirmed tickets.' },
  { id: 'queue', name: 'Delivery queue', role: 'Sends a ticket after it has been issued.' },
];

export const journeys = [
  { id: 'find', name: 'Find a bus', rate: 420, needs: ['search'] },
  { id: 'book', name: 'Book a seat', rate: 180, needs: ['seats', 'pay', 'store'] },
  { id: 'cancel', name: 'Cancel a ticket', rate: 40, needs: ['seats', 'pay', 'store'] },
  { id: 'receive', name: 'Receive a ticket', rate: 80, needs: ['store', 'queue'] },
];

export const serviceName = (id) => services.find((s) => s.id === id)?.name;
export const phases = ['Investigating', 'Mitigating', 'Monitoring', 'Resolved'];

export function impact(failures) {
  const down = new Set(failures);
  const actions = journeys.map((j) => ({ ...j, blockers: j.needs.filter((id) => down.has(id)) }));
  const blocked = actions.filter((a) => a.blockers.length);
  return { actions, blocked, rate: blocked.reduce((n, j) => n + j.rate, 0) };
}

// When all solo gains are zero, a joint repair may still unblock a journey.
// Candidate groups are the missing requirements of each blocked action.
export function plan(failures, chosen = []) {
  const remaining = failures.filter((id) => !chosen.includes(id));
  const before = impact(failures);
  const after = impact(remaining);
  const gain = (ids) => after.rate - impact(remaining.filter((id) => !ids.includes(id))).rate;
  const options = remaining.map((id) => ({ ids: [id], gain: gain([id]) }));
  const groups = after.blocked.map(({ blockers }) => ({ ids: blockers, gain: gain(blockers) }));
  // Smallest useful step first, then largest recovered volume. Never compare repair times.
  const best = groups.sort((a, b) => a.ids.length - b.ids.length || b.gain - a.gain)[0];
  return { before, after, remaining, saved: before.rate - after.rate, options, best };
}

const words = (list, type = 'conjunction') => new Intl.ListFormat('en', { type }).format(list);
export function updateText(incident, audience) {
  const { blocked, actions, rate } = impact(incident.failures);
  if (audience === 'engineering') {
    return [
      incident.id + ' · ' + incident.title,
      incident.phase + ' · Owner: ' + incident.owner,
      'Failed services: ' + (words(incident.failures.map(serviceName)) || 'none'),
      'Estimated exposure: ' + rate + ' attempted actions/h (simulation).',
      ...blocked.map((j) => j.name + ' ← ' + words(j.blockers.map(serviceName))),
      'Latest note: ' + incident.events.at(-1).note,
    ].join('\n');
  }
  if (!rate)
    return incident.phase === 'Resolved'
      ? 'The issue has been resolved. All booking and ticket services are available again.'
      : 'Booking and ticket services are available again. We are monitoring them for further issues.';
  const names = (list, type) =>
    words(
      list.map((a) => a.name.toLowerCase()),
      type,
    );
  const working = actions.filter((a) => !a.blockers.length);
  return (
    'You may be unable to ' +
    names(blocked, 'disjunction') +
    '. ' +
    (working.length ? 'You can still ' + names(working) + '. ' : '') +
    'Our team is working on the issue. We will share another update when service changes.'
  );
}

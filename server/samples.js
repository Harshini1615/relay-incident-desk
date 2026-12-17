import { createIncident, nextEvent } from './incident.js';

// Independent training situations. Never overwrite a saved incident on startup.
export function samples(now = Date.now()) {
  const ago = (minutes) => new Date(now - minutes * 60000).toISOString();
  function fixture(id, title, owner, failures, note, minutes, updates = []) {
    const row = createIncident({ title, owner, failures, note }, ago(minutes));
    row.id = id;
    for (const [when, phase, down, detail] of updates) {
      const event = nextEvent(
        row,
        { owner, phase, failures: down, note: detail, version: row.version },
        ago(when),
      );
      row.events.push(event);
      Object.assign(row, { failures: down, phase, updatedAt: event.time, version: row.version + 1 });
    }
    return row;
  }
  return [
    fixture(
      'INC-1042',
      'Booking and ticket delivery failures',
      'Asha Rao',
      ['seats'],
      'Seat holds are timing out. Passengers can search for buses, but cannot book or cancel.',
      24,
      [
        [
          16,
          'Investigating',
          ['seats', 'queue'],
          'Delivery jobs are backing up too. Confirmed tickets are safe in the ticket store.',
        ],
      ],
    ),
    fixture(
      'INC-1041',
      'Checkout blocked by two services',
      'Dev Shah',
      ['pay', 'seats'],
      'Both the payment check and the seat hold failed. Test them together before reopening checkout.',
      75,
    ),
    fixture(
      'INC-1040',
      'Search results unavailable',
      'Mira Das',
      ['search'],
      'Route lookups returned no results on the test route.',
      1680,
      [
        [1664, 'Monitoring', [], 'The route index has been rebuilt. Watching a sample of searches.'],
        [1640, 'Resolved', [], 'Verified search results for both directions on three test routes.'],
      ],
    ),
  ];
}

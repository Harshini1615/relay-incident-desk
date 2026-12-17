import { test } from 'node:test';
import assert from 'node:assert/strict';
import { impact, plan, updateText, services } from '../shared/model.js';
import { samples } from '../server/samples.js';
import { createIncident, nextEvent } from '../server/incident.js';

test('an outage counts actions once even if multiple services fail', () => {
  assert.equal(impact([]).rate, 0);
  assert.equal(impact(['seats', 'queue']).rate, 300);
  assert.equal(impact(['seats', 'pay']).rate, 220);
  assert.equal(impact(['seats', 'pay', 'store', 'queue', 'search']).rate, 720);
});

test('first demo recovers 220 actions by restoring inventory, with 80 still blocked', () => {
  const [row] = samples();
  const snapshot = structuredClone(row);
  assert.deepEqual(plan(row.failures).best, { ids: ['seats'], gain: 220 });
  const scenario = plan(row.failures, ['seats']);
  assert.equal(scenario.saved, 220);
  assert.equal(scenario.after.rate, 80);
  assert.deepEqual(row, snapshot);
});

test('a joint fix is suggested if neither service works alone', () => {
  const p = plan(['seats', 'pay']);
  assert.deepEqual(
    p.options.map((o) => o.gain),
    [0, 0],
  );
  assert.deepEqual(p.best, { ids: ['seats', 'pay'], gain: 220 });
  assert.equal(plan(['seats', 'pay'], ['seats']).best.gain, 220);
});

test('all 32 failure sets and every subset of repairs are consistent', () => {
  const sets = Array.from({ length: 32 }, (_, mask) =>
    services.filter((_, i) => mask & (1 << i)).map((s) => s.id),
  );
  for (const down of sets) {
    for (const fixes of sets.filter((ids) => ids.every((id) => down.includes(id)))) {
      const p = plan(down, fixes);
      assert.ok(p.saved >= 0 && p.saved <= p.before.rate);
      assert.equal(p.saved + p.after.rate, p.before.rate);
      if (p.best) {
        assert.ok(p.best.gain > 0);
        assert.equal(plan(p.remaining, p.best.ids).saved, p.best.gain);
      } else assert.equal(p.after.rate, 0);
    }
  }
});

test('passenger text omits private notes and internal service names', () => {
  const [row, , resolved] = samples();
  row.events.at(-1).note = 'private trace';
  assert.match(updateText(row, 'engineering'), /private trace/);
  assert.doesNotMatch(updateText(row, 'passengers'), /private trace|inventory|queue|Asha/i);
  assert.match(updateText(row, 'passengers'), /still find a bus/);
  assert.match(updateText(resolved, 'passengers'), /resolved/);
});

test('validation rejects invalid types, blanks, injected fields, duplicates and unknown services', () => {
  const good = { title: 'Seat issue', note: 'Check availability', owner: 'Asha', failures: ['seats'] };
  for (const change of [
    { owner: '  ' },
    { title: {} },
    { note: 'x'.repeat(501) },
    { failures: [] },
    { failures: ['invalid'] },
    { failures: ['pay', 'pay'] },
    { version: 5 },
  ]) {
    assert.throws(() => createIncident({ ...good, ...change }), { status: 400 });
  }
});

test('resolution needs a clean monitoring step; a regression can return to investigation', () => {
  const [row, , resolved] = samples();
  const body = {
    owner: 'Asha',
    note: 'Rechecked flows.',
    version: row.version,
    phase: 'Resolved',
    failures: [],
  };
  assert.throws(() => nextEvent(row, body), /Monitor the recovery/);
  assert.throws(() => nextEvent(row, { ...body, phase: 'Monitoring', failures: ['pay'] }), /Clear all/);
  assert.throws(() => nextEvent(row, { ...body, version: 1 }), { status: 409 });
  assert.throws(() => nextEvent(resolved, { ...body, version: resolved.version }), /read-only/);
  assert.equal(
    nextEvent({ ...row, phase: 'Monitoring' }, { ...body, phase: 'Investigating', failures: ['pay'] })
      .phase,
    'Investigating',
  );
});

test('on a partial repair, remove only the actions with no remaining blocker', () => {
  const result = plan(['search', 'seats', 'pay'], ['seats', 'search']);
  assert.equal(result.before.rate, 640);
  assert.equal(result.after.rate, 220);
  assert.deepEqual(
    result.after.blocked.map((a) => a.id),
    ['book', 'cancel'],
  );
  assert.deepEqual(result.best, { ids: ['pay'], gain: 220 });
});

test('among one-step repairs, the higher recovered volume wins regardless of input order', () => {
  for (const failures of [
    ['queue', 'seats'],
    ['seats', 'queue'],
  ]) {
    assert.deepEqual(plan(failures).best, { ids: ['seats'], gain: 220 });
  }
});

test('ticket store and delivery queue failures count each blocked action once through recovery', () => {
  const failures = ['store', 'queue'];
  const { before } = plan(failures);
  assert.equal(before.rate, 180 + 40 + 80);
  assert.deepEqual(
    before.blocked.map(({ id, blockers }) => ({ id, blockers })),
    [
      { id: 'book', blockers: ['store'] },
      { id: 'cancel', blockers: ['store'] },
      { id: 'receive', blockers: ['store', 'queue'] },
    ],
  );

  const storeRestored = plan(failures, ['store']);
  assert.equal(storeRestored.after.rate, 80);
  assert.equal(storeRestored.saved, 180 + 40);
  assert.deepEqual(
    storeRestored.after.blocked.map(({ id, blockers }) => ({ id, blockers })),
    [{ id: 'receive', blockers: ['queue'] }],
  );

  const queueRestored = plan(failures, ['queue']);
  assert.equal(queueRestored.after.rate, 180 + 40 + 80);
  assert.equal(queueRestored.saved, 0);
  assert.deepEqual(
    queueRestored.after.blocked.map(({ id, blockers }) => ({ id, blockers })),
    [
      { id: 'book', blockers: ['store'] },
      { id: 'cancel', blockers: ['store'] },
      { id: 'receive', blockers: ['store'] },
    ],
  );

  const bothRestored = plan(failures, ['store', 'queue']);
  assert.equal(bothRestored.after.rate, 0);
  assert.equal(bothRestored.saved, 180 + 40 + 80);
  assert.deepEqual(bothRestored.after.blocked, []);
});

import { test, before, after } from 'node:test';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { temporaryDatabase } from '../server/temporary.js';
import { openStore } from '../server/store.js';
import { makeApp } from '../server/app.js';

let db, store, server, base;
before(async () => {
  // This suite always uses an isolated mongod. It never reads MONGODB_URI.
  db = await temporaryDatabase();
  store = await openStore(db.getUri('relay_test'));
  server = makeApp(store).listen(0, '127.0.0.1');
  await once(server, 'listening');
  base = 'http://127.0.0.1:' + server.address().port + '/api/incidents';
});
after(async () => {
  server?.close();
  await store?.close();
  await db?.stop();
});
async function request(path = '', body, { address = base, key } = {}) {
  const res = await fetch(
    address + path,
    body === undefined
      ? {}
      : {
          method: 'POST',
          body: typeof body === 'string' ? body : JSON.stringify(body),
          headers: {
            'Content-Type': 'application/json',
            ...(key !== undefined && { 'Idempotency-Key': key }),
          },
        },
  );
  assert.match(res.headers.get('content-type'), /json/);
  return {
    status: res.status,
    location: res.headers.get('location'),
    data: await res.json(),
  };
}
const example = {
  title: 'Search interrupted',
  failures: ['search'],
  owner: 'Tester',
  note: 'Routes missing.',
};

test('startup is idempotent and summaries omit event history', async () => {
  const second = await openStore(db.getUri('relay_test'));
  await second.close();
  const { data } = await request();
  assert.equal(data.length, 3);
  assert.equal(data[0].id, 'INC-1042');
  assert.ok(data.every((row) => !('events' in row) && !('_id' in row)));
});

test('bad input stays out of MongoDB and API errors have useful status codes', async () => {
  for (const body of ['{', { ...example, failures: ['unknown'] }, { ...example, owner: ' ' }]) {
    assert.equal((await request('', body)).status, 400);
  }
  assert.equal((await request('', { ...example, note: 'a'.repeat(13000) })).status, 413);
  assert.equal((await fetch(base, { method: 'POST', body: 'text' })).status, 415);
  assert.equal((await request('/bogus')).status, 400);
  const malformed = await request('/INC-%ZZ');
  assert.equal(malformed.status, 400);
  assert.equal(malformed.data.error, 'Malformed incident URL.');
  assert.equal((await request('/INC-0000')).status, 404);
  assert.equal((await request()).data.length, 3);
});

test('create, hand off, monitor, resolve, reject late edits and read through a new connection', async () => {
  const created = await request('', example);
  assert.equal(created.status, 201);
  const path = '/' + created.data.id;
  assert.equal((await request(path)).data.title, example.title);
  const events = path + '/events';
  const update = {
    failures: [],
    owner: 'Next responder',
    phase: 'Resolved',
    note: 'Verified both test routes.',
    version: 1,
  };
  assert.equal((await request(events, update)).status, 400);
  const monitoring = await request(events, { ...update, phase: 'Monitoring' });
  assert.equal(monitoring.data.owner, update.owner);
  const resolved = await request(events, { ...update, version: 2 });
  assert.equal(resolved.status, 201);
  assert.equal((await request(events, { ...update, version: 3 })).status, 409);
  const second = await openStore(db.getUri('relay_test'));
  try {
    const saved = await second.get(created.data.id);
    assert.deepEqual(
      saved.events.map((e) => e.phase),
      ['Investigating', 'Monitoring', 'Resolved'],
    );
    assert.equal(saved.version, 3);
  } finally {
    await second.close();
  }
});

test('two simultaneous responders get one successful write and one conflict', async () => {
  const { data } = await request('', example);
  const path = '/' + data.id;
  const results = await Promise.all(
    ['Asha', 'Mira'].map((owner) =>
      request(path + '/events', {
        owner,
        phase: 'Mitigating',
        note: 'Rebuilding index.',
        failures: ['search'],
        version: 1,
      }),
    ),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  const row = (await request(path)).data;
  assert.equal(row.events.length, 2);
  assert.equal(row.version, 2);
  assert.equal(row.owner, results.find((r) => r.status === 201).data.owner);
});

test('a partial recovery persists only confirmed services and retains the earlier snapshot', async () => {
  const { data } = await request('', { ...example, failures: ['seats', 'queue'] });
  const path = '/' + data.id;
  const update = {
    failures: ['queue'],
    owner: 'Tester',
    phase: 'Mitigating',
    note: 'Confirmed a seat hold.',
    version: 1,
  };
  const result = await request(path + '/events', update);
  assert.equal(result.status, 201);
  const saved = (await request(path)).data;
  assert.deepEqual(saved.failures, ['queue']);
  assert.deepEqual(
    saved.events.map((e) => e.failures),
    [['seats', 'queue'], ['queue']],
  );
});

async function creationFixture(context, name, handler = makeApp) {
  const uri = db.getUri(name);
  const database = await openStore(uri, false);
  const http = createServer(handler(database));

  context.after(async () => {
    try {
      if (http.listening) {
        await new Promise((resolve) => {
          http.close(resolve);
          http.closeAllConnections();
        });
      }
    } finally {
      await database.close();
    }
  });

  http.listen(0, '127.0.0.1');
  await once(http, 'listening');
  const address = 'http://127.0.0.1:' + http.address().port + '/api/incidents';

  return {
    uri,
    database,
    create: (body, key) => request('', body, { address, key }),
    read: (path, body) => request(path, body, { address }),
  };
}

function overlapCreations(database, arrivals) {
  const { promise: ready, resolve: release } = Promise.withResolvers();

  return makeApp({
    ...database,
    async insertWithKey(incident, key, fingerprint) {
      arrivals.push(key);
      if (arrivals.length === 2) release();

      await Promise.race([
        ready,
        delay(5000, undefined, { ref: false }).then(() => {
          throw new Error('Both create requests must reach the insert');
        }),
      ]);

      return database.insertWithKey(incident, key, fingerprint);
    },
  });
}

function assertReplay(retry, original) {
  assert.equal(retry.status, 200);
  assert.equal(retry.location, original.location);
  assert.deepEqual(retry.data, original.data);
}

async function assertOnlyIncident(database, expected) {
  const summaries = await database.list();
  assert.deepEqual(summaries.map(({ id }) => id), [expected.id]);
  assert.deepEqual(await database.get(expected.id), expected);
}

test('repeating a create with the same key returns the original incident', async (context) => {
  const { create, database } = await creationFixture(context, 'creation_replay');
  const created = await create(example, 'same-submission');

  assert.equal(created.status, 201);
  assert.equal(created.location, '/api/incidents/' + created.data.id);
  assert.equal(created.data.version, 1);
  assert.equal(created.data.events.length, 1);
  assert.ok(!Object.hasOwn(created.data, 'creationKey'));
  assert.ok(!Object.hasOwn(created.data, 'creationFingerprint'));

  assertReplay(await create(example, 'same-submission'), created);
  await assertOnlyIncident(database, created.data);
});

test('simultaneous creates with the same key write one incident', async (context) => {
  const arrivals = [];
  const { create, database } = await creationFixture(context, 'creation_race', (store) =>
    overlapCreations(store, arrivals),
  );
  const key = 'concurrent-submission';
  const results = await Promise.all([create(example, key), create(example, key)]);

  assert.deepEqual(arrivals, [key, key], 'both requests reached insertWithKey');
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 201]);
  const created = results.find(({ status }) => status === 201);
  const replayed = results.find(({ status }) => status === 200);
  assertReplay(replayed, created);
  assert.equal(created.data.events.length, 1);
  await assertOnlyIncident(database, created.data);
});

test('retrying after the create response is lost returns the committed incident', async (context) => {
  let dropped = false;

  const { create, uri } = await creationFixture(context, 'creation_lost_response', (database) => {
    const app = makeApp(database);

    return (req, res) => {
      const end = res.end;
      res.end = function (...args) {
        if (!dropped && req.method === 'POST' && this.statusCode === 201) {
          dropped = true;
          return this.destroy();
        }
        return end.apply(this, args);
      };
      app(req, res);
    };
  });

  await assert.rejects(create(example, 'lost-response'), TypeError);
  assert.equal(dropped, true);

  const observer = await openStore(uri, false);
  try {
    const summaries = await observer.list();
    assert.equal(summaries.length, 1);
    const saved = await observer.get(summaries[0].id);
    assert.equal(saved.version, 1);
    assert.equal(saved.events.length, 1);

    assertReplay(await create(example, 'lost-response'), {
      location: '/api/incidents/' + saved.id,
      data: saved,
    });
    await assertOnlyIncident(observer, saved);
  } finally {
    await observer.close();
  }
});

test('reusing a key with different incident details returns 409', async (context) => {
  const { create, database } = await creationFixture(context, 'creation_conflict');
  const created = await create(example, 'original-details');
  assert.equal(created.status, 201);

  const conflict = await create(
    { ...example, note: 'Changed timeline note.' },
    'original-details',
  );

  assert.equal(conflict.status, 409);
  assert.match(conflict.data.error, /already used for a different incident/);
  assertReplay(await create(example, 'original-details'), created);
  await assertOnlyIncident(database, created.data);
});

test('identical payloads with different keys create independent incidents', async (context) => {
  const { create, database } = await creationFixture(context, 'creation_independent');
  const first = await create(example, 'first-submission');
  const second = await create(example, 'second-submission');

  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  assert.notEqual(first.data.id, second.data.id);
  assert.notEqual(first.location, second.location);
  assert.deepEqual(
    (await database.list()).map(({ id }) => id).sort(),
    [first.data.id, second.data.id].sort(),
  );
});

test('unkeyed requests still create distinct incidents alongside keyed requests', async (context) => {
  const { create, database } = await creationFixture(context, 'creation_legacy');
  const keyed = await create(example, 'keyed-submission');
  const first = await create(example);
  const second = await create(example);
  const results = [keyed, first, second];

  assert.ok(results.every(({ status }) => status === 201));
  const ids = results.map(({ data }) => data.id);
  assert.equal(new Set(ids).size, 3);
  assert.deepEqual((await database.list()).map(({ id }) => id).sort(), ids.sort());
});

test('a create replay after an incident update returns the current incident', async (context) => {
  const { create, read, database } = await creationFixture(context, 'creation_after_update');
  const created = await create(example, 'updated-incident');
  assert.equal(created.status, 201);

  const updated = await read('/' + created.data.id + '/events', {
    owner: 'New responder',
    note: 'Confirmed the search issue.',
    failures: ['search'],
    phase: 'Mitigating',
    version: 1,
  });

  assert.equal(updated.status, 201);
  assert.equal(updated.data.version, 2);
  assert.equal(updated.data.events.length, 2);
  assertReplay(await create(example, 'updated-incident'), {
    location: created.location,
    data: updated.data,
  });
  await assertOnlyIncident(database, updated.data);
});

test('public demo isolates visitors, retries, stale edits and reset', async t => {
  const { hostedApp, startDatabase } = await import('../server/hosted.js');
  const demo = await startDatabase({ uri: db.getUri('relay_demo') });
  const server = createServer(hostedApp(async () => demo.sessions));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.close();
    await demo.close();
  });
  async function send(token, path = '', body, extra = {}) {
    const url = 'http://127.0.0.1:' + server.address().port + '/api/relay?path=' + encodeURIComponent(path);
    const r = await fetch(url, {
      headers: {
        'X-Relay-Client': '1',
        ...(token && { Cookie: token }),
        ...(body && { 'Content-Type': 'application/json' }),
        ...extra,
      },
      method: body ? 'POST' : 'GET',
      body: body && JSON.stringify(body),
    });
    const set = r.headers.get('Set-Cookie');
    return { status: r.status, data: await r.json(), token: set?.split(';')[0], set };
  }
  const a = await send(null);
  const b = await send(null);
  assert.equal(a.data.length, 3);
  assert.notEqual(a.token, b.token);
  assert.match(a.set, /HttpOnly; SameSite=Strict; Secure/);
  const body = { owner: 'Sample', title: 'Checkout test', note: 'Test failed', failures: ['pay'] };
  const headers = { 'Idempotency-Key': 'test-key' };
  const pair = await Promise.all([send(a.token, '', body, headers), send(a.token, '', body, headers)]);
  assert.deepEqual(pair.map(v => v.status).sort(), [200,201]);
  assert.equal(pair[0].data.id, pair[1].data.id);
  assert.equal((await send(a.token,'',{...body,title:'Changed title'},headers)).status,409);
  assert.equal((await send(b.token,'/'+pair[0].data.id)).status,404);
  const other = await send(b.token, '', body, headers);
  assert.equal(other.status,201);
  assert.notEqual(other.data.id,pair[0].data.id);
  assert.equal((await send(null, '', body)).status,409);
  assert.equal((await send(a.token, '', body, {Origin: 'https://unrelated.invalid'})).status,403);
  assert.equal((await send(a.token, '', body, {'X-Relay-Client':'0'})).status,403);
  const route = '/INC-1042/events';
  const change = { owner:'Sample', note:'Queue checked', failures:['seats'], phase:'Mitigating', version:2 };
  const race = await Promise.all([send(a.token,route,change),send(a.token,route,change)]);
  assert.deepEqual(race.map(v=>v.status).sort(),[201,409]);
  assert.equal((await send(a.token,'/INC-1042')).data.version,3);
  assert.equal((await send(b.token,'/INC-1042')).data.version,2);
  assert.equal((await send(a.token, 'reset', {})).status,200);
  assert.equal((await send(a.token,route,change)).status,409);
  assert.equal((await send(a.token)).data.length,3);
  assert.equal((await send(b.token)).data.length,4);
});

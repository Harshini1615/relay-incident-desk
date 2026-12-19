// The public simulator gets its own collection. Local incidents are never exposed.
import { randomBytes, createHash } from 'node:crypto';
import { Problem, conflict } from './incident.js';
import { samples } from './samples.js';

const lifetime = 2 * 60 * 60;
const digest = value => createHash('sha256').update(value).digest('hex');
const expired = () => new Problem(409, 'The practice session expired. Reload to start a new simulation.');
const full = () => new Problem(429, 'Practice limit reached. Reset the demo to start again.');

export async function workspaces(db) {
  const collection = db.collection('relay_demo_sessions');
  await collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });

  async function open(token, allowNew) {
    let row = token && await collection.findOne({
      _id: digest(token), expiresAt: { $gt: new Date() },
    });
    if (!row) {
      if (!allowNew) throw expired();
      if (await collection.estimatedDocumentCount() >= 1000) {
        throw new Problem(503, 'The demo is at capacity. Please try again later.');
      }
      token = randomBytes(32).toString('hex');
      row = {
        _id: digest(token), expiresAt: new Date(Date.now() + lifetime * 1000),
        revision: 1, incidents: samples(), keys: [],
      };
      await collection.insertOne(row);
    }
    // Compare the revision in the same MongoDB write as the change. Retry a
    // racing write against its latest state, including any saved creation keys.
    async function write(apply) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const result = apply(row);
        if (result.done) return result.value;
        if (row.revision >= 80) throw full();
        const saved = await collection.updateOne(
          { _id: row._id, revision: row.revision, expiresAt: { $gt: new Date() } },
          { $set: { incidents: row.incidents, keys: row.keys }, $inc: { revision: 1 } },
        );
        if (saved.modifiedCount) return result.value;
        row = await collection.findOne({ _id: row._id, expiresAt: { $gt: new Date() } });
        if (!row) throw expired();
      }
      throw conflict();
    }
    function add(incident, key, fingerprint) {
      return write(state => {
        const prior = key && state.keys.find(k => k.key === key);
        if (prior) {
          const saved = state.incidents.find(r => r.id === prior.id);
          return { done: true, value: prior.fingerprint === fingerprint ?
            { incident: saved, created: false } : null };
        }
        if (state.incidents.length >= 15) throw full();
        if (state.incidents.some(r => r.id === incident.id)) throw conflict();
        state.incidents.push(incident);
        if (key) state.keys.push({ key, fingerprint, id: incident.id });
        return { value: key ? { incident, created: true } : incident };
      });
    }
    return {
      token,
      store: {
        list: async () => row.incidents.map(({ events, ...summary }) => summary)
          .sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)),
        get: async id => row.incidents.find(r => r.id === id),
        insert: incident => add(incident),
        insertWithKey: add,
        append: (id, version, event) => write(state => {
          const current = state.incidents.find(r => r.id === id);
          if (!current || current.version !== version) throw conflict();
          current.events.push(event);
          Object.assign(current, {
            owner: event.owner, failures: event.failures, phase: event.phase,
            updatedAt: event.time, version: version + 1,
          });
          return { value: current };
        }),
      },
    };
  }
  return { open, reset: token => collection.deleteOne({ _id: digest(token) }) };
}

const cookie = '__Secure-relay=';
const attributes = '; Path=/api/relay; HttpOnly; SameSite=Strict; Secure';

export function publicAccess(getDatabase) {
  let windowEnd = 0;
  const requests = new Map();
  return async (req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff');
    const site = req.get('Sec-Fetch-Site');
    const origin = req.get('Origin');
    if (req.get('X-Relay-Client') !== '1' || (site && site !== 'same-origin') ||
        (origin && origin !== 'https://' + req.get('Host'))) {
      throw new Problem(403, 'Use Relay from the demo page.');
    }
    if (!['GET', 'POST'].includes(req.method)) throw new Problem(405, 'Unsupported method.');
    if (req.get('content-encoding') || Number(req.get('content-length')) > 12288) {
      throw new Problem(413, 'Use a small uncompressed request.');
    }
    const path = req.path;
    const reset = path === '/reset' && req.method === 'POST';
    if (!reset && !/^\/incidents(?:\/INC-[A-F0-9]{4,8}(?:\/events)?)?$/.test(path)) {
      throw new Problem(404, 'Unknown demo route.');
    }
    if (Date.now() >= windowEnd) {
      requests.clear();
      windowEnd = Date.now() + 60000;
    }
    const client = (req.get('x-vercel-forwarded-for') || req.socket.remoteAddress || '').split(',')[0];
    const count = (requests.get(client) || 0) + 1;
    if (requests.size > 2500 || count > 120) throw new Problem(429, 'Please wait a minute and retry.');
    requests.set(client, count);
    const token = req.get('Cookie')?.match(/(?:^|;\s*)__Secure-relay=([a-f0-9]{64})(?:;|$)/)?.[1];
    const sessions = await getDatabase();
    if (reset) {
      if (token) await sessions.reset(token);
      res.set('Set-Cookie', cookie + attributes + '; Max-Age=0');
      return res.json({ reset: true });
    }
    const session = await sessions.open(token, req.method === 'GET');
    if (token !== session.token) {
      res.set('Set-Cookie', cookie + session.token + attributes + '; Max-Age=' + lifetime);
      if (token) res.set('X-Relay-Restarted', '1');
    }
    res.locals.store = session.store;
    next();
  };
}

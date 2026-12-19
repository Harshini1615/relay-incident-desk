import express from 'express';
import { createHash } from 'node:crypto';
import { Problem, createIncident, nextEvent, conflict } from './incident.js';

export function makeApp(store, prepare) {
  const app = express();
  app.disable('x-powered-by');
  const api = express.Router();
  api.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });
  if (prepare) api.use(prepare);
  api.use(express.json({ limit: '12kb' }));
  api.use((req, _res, next) => {
    if (req.method === 'POST' && !req.is('application/json')) {
      throw new Problem(415, 'Send application/json.');
    }
    next();
  });

  async function find(id, storage) {
    if (!/^INC-[A-F0-9]{4,8}$/.test(id)) throw new Problem(400, 'Invalid incident ID.');
    const row = await storage.get(id);
    if (!row) throw new Problem(404, 'Incident not found.');
    return row;
  }

  api.get('/incidents', async (_req, res) => res.json(await (res.locals.store || store).list()));
  api.get('/incidents/:id', async (req, res) => res.json(await find(req.params.id, res.locals.store || store)));
  api.post('/incidents', async (req, res) => {
    const key = req.get('Idempotency-Key');
    if (key !== undefined && !/^[A-Za-z0-9._~-]{1,128}$/.test(key)) {
      throw new Problem(400, 'Invalid Idempotency-Key.');
    }
    const incident = createIncident(req.body);
    let row = incident;
    let status = 201;
    if (key === undefined) {
      row = await (res.locals.store || store).insert(incident);
    } else {
      const { title, owner, failures, events } = incident;
      const fingerprint = createHash('sha256')
        .update(JSON.stringify([title, owner, events[0].note, [...failures].sort()]))
        .digest('hex');
      const saved = await (res.locals.store || store).insertWithKey(incident, key, fingerprint);
      if (!saved) throw new Problem(409, 'This submission key was already used for a different incident.');
      row = saved.incident;
      status = saved.created ? 201 : 200;
    }
    res
      .location(prepare ? '/api/relay?path=/' + row.id : '/api/incidents/' + row.id)
      .status(status)
      .json(row);
  });
  api.post('/incidents/:id/events', async (req, res) => {
    const current = await find(req.params.id, res.locals.store || store);
    const event = nextEvent(current, req.body);
    const saved = await (res.locals.store || store).append(current.id, current.version, event);
    if (!saved) throw conflict();
    res.status(201).json(saved);
  });
  api.use(() => {
    throw new Problem(404, 'Unknown API route.');
  });
  api.use((error, _req, res, _next) => {
    if (error instanceof Problem) return res.status(error.status).json({ error: error.message });
    if (error instanceof URIError && error.status === 400) {
      return res.status(400).json({ error: 'Malformed incident URL.' });
    }
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large.' });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON.' });
    if (error.status === 415) return res.status(415).json({ error: 'Unsupported encoding.' });
    console.error('Incident API error:', error.name);
    res.status(503).json({ error: 'Storage unavailable. Check the connection and retry.' });
  });
  app.use('/api', api);
  return app;
}

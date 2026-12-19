import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Clock3,
  FileText,
  FlaskConical,
  History,
  Layers3,
  MessageSquarePlus,
  Network,
  Plus,
  RefreshCw,
  Search,
  UserRound,
} from 'lucide-react';
import { impact, serviceName } from '../shared/model.js';
import { hosted, request, when } from './api.js';
import { Workspace, ServiceModel } from './Impact.jsx';
import { Editor, Share } from './Dialogs.jsx';
import './styles.css';

function Tag({ phase }) {
  return (
    <span className={'tag ' + phase}>
      <i />
      {phase}
    </span>
  );
}

function Header({ page, create }) {
  return (
    <header>
      <div className="shell mast">
        <a href="#INC-1042" className="brand">
          <img width="35" height="35" src={import.meta.env.BASE_URL + 'relay.svg'} alt="" />
          Relay
        </a>
        <nav>
          <a href="#incidents" aria-current={page !== 'model' ? 'page' : undefined}>
            <Layers3 size={17} />
            Incidents
          </a>
          <a href="#model" aria-current={page === 'model' ? 'page' : undefined}>
            <Network size={17} />
            Service model
          </a>
        </nav>
        <div className="sandbox">
          <FlaskConical size={15} />
          Simulation
        </div>
        <button className="btn dark" onClick={create}>
          <Plus size={17} />
          New incident
        </button>
      </div>
    </header>
  );
}

function DemoNotice() {
  const [busy, setBusy] = useState(false);
  const [restarted, setRestarted] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const show = () => setRestarted(true);
    window.addEventListener('relay-restarted', show);
    return () => window.removeEventListener('relay-restarted', show);
  }, []);
  async function reset() {
    if (!window.confirm('Reset this practice session and discard its edits?')) return;
    setBusy(true);
    try {
      await request('reset', {});
      window.history.replaceState(null, '', window.location.pathname + '#INC-1042');
      window.location.reload();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }
  return (
    <aside className="practice">
      <div className="shell">
        <span role="status">
          <strong>{restarted ? 'New session.' : 'Practice session.'}</strong>{' '}
          Changes are temporary. Use fictional names and notes.
          {error && ' ' + error}
        </span>
        <button type="button" onClick={reset} disabled={busy}>Reset demo</button>
      </div>
    </aside>
  );
}

function Timeline({ events }) {
  return (
    <section className="surface timeline">
      <div className="row card-header">
        <h2>
          <History size={19} />
          Incident timeline <span className="count">{events.length}</span>
        </h2>
        <small>Latest first · Local time</small>
      </div>
      <ol>
        {events
          .map((event, index) => {
            const prev = events[index - 1];
            const delta = impact(event.failures).rate - (prev ? impact(prev.failures).rate : 0);
            return (
              <li key={index}>
                <time dateTime={event.time}>{when(event.time)}</time>
                <div className="marker">
                  <i />
                </div>
                <div className="entry">
                  <div className="by">
                    <strong>{event.owner}</strong>
                    <Tag phase={event.phase} />
                  </div>
                  <p>{event.note}</p>
                  <small>
                    {event.failures.length
                      ? 'Unavailable · ' + event.failures.map(serviceName).join(', ')
                      : 'All services available'}
                  </small>
                </div>
                <span className={'delta ' + (delta > 0 ? 'plus' : '')}>
                  {delta > 0 ? '+' : ''}
                  {delta} blocked/h
                </span>
              </li>
            );
          })
          .reverse()}
      </ol>
    </section>
  );
}

function Detail({ incident, open, refresh }) {
  const { title, phase, id, createdAt, owner } = incident;
  return (
    <>
      <div className="crumb">
        <a href="#incidents">
          <ArrowLeft size={15} />
          All incidents
        </a>
        <span>/</span>
        {id}
        <button
          className="icon-btn"
          title="Refresh incident"
          aria-label="Refresh incident"
          onClick={refresh}
        >
          <RefreshCw size={14} />
        </button>
      </div>
      <div className="record row">
        <div>
          <h1>{title}</h1>
          <div className="meta">
            <Tag phase={phase} />
            <span>
              <UserRound size={15} />
              {owner}
            </span>
            <span>
              <Clock3 size={15} />
              Opened {when(createdAt)}
            </span>
          </div>
        </div>
        <div className="actions">
          <button className="btn" onClick={() => open({ type: 'share' })}>
            <FileText size={16} />
            Status update
          </button>
          {phase !== 'Resolved' && (
            <button className="btn primary" onClick={() => open({ type: 'edit' })}>
              <MessageSquarePlus size={16} />
              Log update
            </button>
          )}
        </div>
      </div>
      <Workspace
        key={id + incident.version}
        incident={incident}
        review={(remaining) => open({ type: 'edit', remaining })}
      />
      <Timeline events={incident.events} />
    </>
  );
}

function List({ rows }) {
  const [filter, setFilter] = useState('All');
  const [query, setQuery] = useState('');
  const results = rows.filter(
    (r) =>
      (filter === 'All' || (filter === 'Resolved') === (r.phase === 'Resolved')) &&
      [r.title, r.owner, r.id].join(' ').toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <section className="list">
      <div className="eyebrow">
        <Activity size={16} />
        Bus booking simulation
      </div>
      <h1>Incidents</h1>
      <p className="lead">
        Each incident is an independent scenario. Open one to trace the impact and compare repairs.
      </p>
      <div className="row filters">
        <label className="search">
          <Search size={17} />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search incidents"
            placeholder="Search by title, ID or owner"
          />
        </label>
        <div className="switch">
          {['All', 'Open', 'Resolved'].map((tab) => (
            <button key={tab} aria-pressed={tab === filter} onClick={() => setFilter(tab)}>
              {tab}
            </button>
          ))}
        </div>
      </div>
      <div className="surface">
        {results.map((row) => (
          <a className="list-item" key={row.id} href={'#' + row.id}>
            <div>
              <small>
                {row.id} · {row.owner}
              </small>
              <h3>{row.title}</h3>
            </div>
            <Tag phase={row.phase} />
            <strong>{impact(row.failures).rate} blocked/h</strong>
            <ArrowRight size={18} />
          </a>
        ))}
        {!results.length && (
          <p className="empty">
            No matching incidents. Try a different search or create a new incident.
          </p>
        )}
      </div>
    </section>
  );
}

const route = () => window.location.hash.slice(1) || 'INC-1042';
function App() {
  const [page, setPage] = useState(route);
  const [revision, setRevision] = useState(0);
  const [view, setView] = useState({});
  const [modal, setModal] = useState(null);
  function refresh() {
    setModal(null);
    setRevision((r) => r + 1);
  }
  useEffect(() => {
    function navigate() {
      setPage(route());
      setModal(null);
      window.scrollTo(0, 0);
    }
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  useEffect(() => {
    if (page === 'model') return;
    const controller = new AbortController();
    setView({});
    request(page === 'incidents' ? '' : '/' + encodeURIComponent(page), null, controller.signal)
      .then((data) => setView({ page, data }))
      .catch((error) => {
        if (!controller.signal.aborted) setView({ page, error });
      });
    return () => controller.abort();
  }, [page, revision]);

  function saved(data) {
    setModal(null);
    if (page === data.id) setView({ page, data });
    else window.location.hash = data.id;
    window.scrollTo(0, 0);
  }
  const data = view.page === page ? view.data : null;
  return (
    <>
      <Header page={page} create={() => setModal({ type: 'new' })} />
      {hosted && <DemoNotice />}
      <main className="shell">
        {page === 'model' ? (
          <ServiceModel />
        ) : view.page === page && view.error ? (
          <div className="surface empty" role="alert">
            <p>{view.error.message}</p>
            <button className="btn" onClick={refresh}>
              Retry
            </button>{' '}
            <a href="#incidents">All incidents</a>
          </div>
        ) : !data ? (
          <p role="status" className="empty">
            Loading incidents…
          </p>
        ) : page === 'incidents' ? (
          <List rows={data} />
        ) : (
          <Detail incident={data} open={setModal} refresh={refresh} />
        )}
        <footer>
          Relay · Bus booking simulation{' '}
          <span>Illustrative hourly estimates · No live systems connected</span>
        </footer>
      </main>
      {modal?.type === 'share' && <Share incident={data} close={() => setModal(null)} />}
      {['new', 'edit'].includes(modal?.type) && (
        <Editor
          incident={modal.type === 'edit' ? data : null}
          recovery={modal.remaining}
          onSave={saved}
          close={() => setModal(null)}
          refresh={refresh}
        />
      )}
    </>
  );
}
createRoot(document.getElementById('root')).render(<App />);

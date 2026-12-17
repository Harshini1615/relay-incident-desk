import React, { useState } from 'react';
import {
  Armchair,
  ArrowRight,
  BusFront,
  CircleAlert,
  Check,
  CheckCircle2,
  CreditCard,
  Database,
  GitFork,
  Mail,
  MapPinned,
  MessageSquareText,
  MousePointer2,
  Search,
  SlidersHorizontal,
  Ticket,
  TicketX,
} from 'lucide-react';
import { services, serviceName, journeys, plan } from '../shared/model.js';
import { toggle } from './api.js';

const icons = {
  search: MapPinned,
  seats: Armchair,
  pay: CreditCard,
  store: Database,
  queue: MessageSquareText,
  find: Search,
  book: BusFront,
  cancel: TicketX,
  receive: Mail,
};

// Vertical positions match the percentage-based node columns, even as the map grows.
function y(index, count) {
  return 9 + (index * 82) / (count - 1);
}

function ImpactMap({ scenario, failures, preview, setPreview }) {
  const [focus, setFocus] = useState('');
  const { before, after, remaining } = scenario;
  const data = preview ? after : before;
  const down = preview ? remaining : failures;
  const action = data.actions.find((a) => a.id === focus);
  const service = services.find((s) => s.id === focus);
  const related = data.actions.filter((a) => a.needs.includes(focus));
  const description = action
    ? action.blockers.length
      ? 'Blocked by ' + action.blockers.map(serviceName).join(' and ') + '.'
      : 'Available. Uses ' + action.needs.map(serviceName).join(', ') + '.'
    : service
      ? service.role + ' Supports ' + related.length + (related.length === 1 ? ' action.' : ' actions.')
      : 'Select a service or passenger action to trace its connections.';

  function drawNode(node, i, isAction) {
    const failed = isAction ? node.blockers.length > 0 : down.includes(node.id);
    const Icon = icons[node.id];
    const lit =
      !focus ||
      focus === node.id ||
      (isAction ? node.needs.includes(focus) : action?.needs.includes(node.id));
    return (
      <button
        key={node.id}
        type="button"
        aria-pressed={focus === node.id}
        aria-label={
          node.name +
          (failed ? ', unavailable' : ', available') +
          (isAction ? ', ' + node.rate + ' per hour' : '')
        }
        style={{ top: y(i, isAction ? journeys.length : services.length) + '%' }}
        className={
          'node ' + (isAction ? 'end ' : 'start ') + (failed ? 'down ' : '') + (!lit ? 'muted' : '')
        }
        onClick={() => setFocus(focus === node.id ? '' : node.id)}
      >
        <span className="node-icon">
          <Icon size={18} />
        </span>
        <span className="node-title">{node.name}</span>
        {isAction ? (
          <span className="node-rate">{node.rate}/h</span>
        ) : failed ? (
          <CircleAlert className="state-icon" size={16} />
        ) : (
          <CheckCircle2 className="state-icon" size={16} />
        )}
      </button>
    );
  }

  return (
    <section className="surface impact">
      <div className="row card-header">
        <h2>
          <GitFork size={19} />
          Impact map
        </h2>
        <div className="switch" aria-label="Map view" role="group">
          <button aria-pressed={!preview} onClick={() => setPreview(false)}>
            Current
          </button>
          <button aria-pressed={preview} onClick={() => setPreview(true)}>
            Preview
          </button>
        </div>
      </div>
      <div className="canvas">
        <div className="row labels">
          <span>Services</span>
          <span>Passenger actions</span>
        </div>
        <div className="network">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            {data.actions.flatMap((a, i) =>
              a.needs.map((id) => {
                const from = y(
                  services.findIndex((s) => s.id === id),
                  services.length,
                );
                const to = y(i, journeys.length);
                const active = focus === id || focus === a.id;
                return (
                  <path
                    key={a.id + id}
                    d={'M0 ' + from + ' C48 ' + from + ' 52 ' + to + ' 100 ' + to}
                    className={
                      (down.includes(id) ? 'broken ' : '') + (active ? 'trace' : focus ? 'fade' : '')
                    }
                  />
                );
              }),
            )}
          </svg>
          {services.map((s, i) => drawNode(s, i, false))}
          {data.actions.map((a, i) => drawNode(a, i, true))}
        </div>
        <div className="map-key">
          <span>
            <i className="dot" />
            Available
          </span>
          <span>
            <i className="dot red" />
            Unavailable
          </span>
          <b>
            {data.blocked.length} of {journeys.length} actions blocked
          </b>
        </div>
      </div>
      <div className="hint" aria-live="polite">
        <MousePointer2 size={16} />
        {description}
      </div>
    </section>
  );
}

function Planner({ incident, chosen, change, scenario, review }) {
  const { before, after, saved } = scenario;
  const recommended = plan(incident.failures).best;
  const calm = !before.rate;
  return (
    <aside className="planner">
      <h2>
        <SlidersHorizontal size={19} />
        Recovery planner
      </h2>
      {calm ? (
        <div className="recovered">
          <CheckCircle2 size={42} />
          <h3>All four actions available</h3>
          <p>
            {incident.phase === 'Resolved'
              ? 'This incident is closed. The timeline preserves each change.'
              : 'Check booking, cancellation and delivery before resolving. Log the results in an update.'}
          </p>
        </div>
      ) : (
        <>
          <div className="projection" aria-live="polite">
            <p>Estimated blocked actions per hour</p>
            <div className="numbers">
              <strong>{before.rate}</strong>
              <ArrowRight size={30} />
              <strong>{after.rate}</strong>
            </div>
            <div className="meter">
              <span style={{ width: (after.rate / before.rate) * 100 + '%' }} />
            </div>
            <p className="saved">
              {saved
                ? saved + ' fewer blocked per hour (' + Math.round((saved * 100) / before.rate) + '%)'
                : chosen.length
                  ? 'Other failures still block every affected action.'
                  : 'Select a service to preview the change.'}
            </p>
          </div>
          <div className="choose">
            <div className="row">
              <strong>Simulate restoring</strong>
              <button className="link" onClick={() => change(chosen.length ? [] : recommended.ids)}>
                {chosen.length ? 'Clear' : 'Use suggestion'}
              </button>
            </div>
            {incident.failures.map((id) => (
              <label className="option" key={id}>
                <input
                  type="checkbox"
                  checked={chosen.includes(id)}
                  onChange={() => change(toggle(chosen, id))}
                />
                <span className="checkmark">
                  <Check size={14} />
                </span>
                {serviceName(id)}
                {recommended.ids.includes(id) && (
                  <small>{recommended.ids.length > 1 ? 'Joint fix' : 'Try first'}</small>
                )}
              </label>
            ))}
          </div>
          <div className="plan-end">
            <p>
              {recommended.ids.length > 1
                ? 'No single fix unblocks an action. Try the marked services together.'
                : 'Suggested by actions recovered in one step. Repair times are unknown.'}
            </p>
            <button
              className="btn mint"
              disabled={!chosen.length}
              onClick={() => review(scenario.remaining)}
            >
              Review recovery <ArrowRight size={17} />
            </button>
          </div>
        </>
      )}
    </aside>
  );
}

export function Workspace({ incident, review }) {
  const [chosen, setChosen] = useState(() => plan(incident.failures).best?.ids || []);
  const [preview, setPreview] = useState(false);
  const scenario = plan(incident.failures, chosen);
  return (
    <div className="work">
      <ImpactMap
        scenario={scenario}
        failures={incident.failures}
        preview={preview}
        setPreview={setPreview}
      />
      <Planner
        incident={incident}
        scenario={scenario}
        chosen={chosen}
        review={review}
        change={(ids) => {
          setChosen(ids);
          setPreview(true);
        }}
      />
    </div>
  );
}

export function ServiceModel() {
  return (
    <section className="model">
      <div className="eyebrow">
        <Ticket size={16} />
        Bus booking simulation
      </div>
      <h1>Service model</h1>
      <p className="lead">
        Each passenger action needs every service listed in its row. One failure blocks the whole action.
      </p>
      <div className="surface model-table">
        <div className="model-line labels">
          <span>Passenger action</span>
          <span>Required services</span>
          <span>Attempts / h</span>
        </div>
        {journeys.map((j) => (
          <div className="model-line" key={j.id}>
            <strong>{j.name}</strong>
            <span>{j.needs.map(serviceName).join(' · ')}</span>
            <b>{j.rate}</b>
          </div>
        ))}
      </div>
      <div className="explain">
        <article className="surface">
          <h2>Why count actions?</h2>
          <p>
            One person can search, book and receive a ticket. These sample hourly volumes describe
            attempts, so they cannot tell us how many different people experienced an issue.
          </p>
        </article>
        <article className="surface">
          <h2>What if two services fail?</h2>
          <p>
            If inventory and payments fail together, the same 180 bookings and 40 cancellations are at
            risk. Count 220 attempts once. Restoring either service alone still leaves both actions
            blocked.
          </p>
        </article>
        <article className="surface">
          <h2>How are fixes ranked?</h2>
          <p>
            First find the smallest set of repairs that unblocks an action. For a tie, choose the set
            that restores the most attempts. The planner has no access to infrastructure or repair times.
          </p>
        </article>
      </div>
    </section>
  );
}

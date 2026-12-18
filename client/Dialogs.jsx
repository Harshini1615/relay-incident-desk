import React, { useEffect, useRef, useState } from 'react';
import { ArrowRight, Check, Copy, X } from 'lucide-react';
import { services, impact, updateText } from '../shared/model.js';
import { toggle, request } from './api.js';

export function Dialog({ title, close, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      aria-labelledby="modal-title"
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="row dialog-title">
        <h2 id="modal-title">{title}</h2>
        <button className="icon-btn" aria-label="Close" onClick={close}>
          <X size={21} />
        </button>
      </div>
      {children}
    </dialog>
  );
}

export function Editor({ incident, recovery, onSave, close, refresh }) {
  const creating = !incident;
  const reviewing = recovery !== undefined;
  const [title, setTitle] = useState('');
  const [owner, setOwner] = useState(incident?.owner || '');
  const [failures, setFailures] = useState(recovery ?? incident?.failures ?? []);
  const [note, setNote] = useState('');
  const [activePhase, setActivePhase] = useState(
    reviewing || incident?.phase === 'Mitigating' ? 'Mitigating' : 'Investigating',
  );
  const [resolve, setResolve] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const submission = useRef(null);
  const createPayload = creating
    ? JSON.stringify([title.trim(), owner.trim(), note.trim(), [...failures].sort()])
    : null;
  const updateConflict = !creating && error?.status === 409;
  const createConflict = creating && error?.status === 409 && error.payload === createPayload;
  const phase = failures.length || creating ? activePhase : resolve ? 'Resolved' : 'Monitoring';
  const restoring =
    reviewing &&
    incident.failures
      .filter((id) => !recovery.includes(id))
      .map((id) => services.find((s) => s.id === id).name)
      .join(', ');
  const heading = creating ? 'New incident' : reviewing ? 'Review recovery' : 'Log update';
  const submitLabel = creating
    ? 'Create incident'
    : reviewing
      ? 'Confirm recovery'
      : resolve
        ? 'Resolve incident'
        : 'Save update';

  async function save(e) {
    e.preventDefault();
    if (busy || updateConflict || createConflict) return;
    setBusy(true);
    setError(null);
    try {
      const data = { owner, note, failures };
      let saved;
      if (creating) {
        if (submission.current?.payload !== createPayload) {
          const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
          const key = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
          submission.current = { payload: createPayload, key };
        }
        saved = await request('', { ...data, title }, undefined, {
          idempotencyKey: submission.current.key,
        });
      } else {
        saved = await request('/' + incident.id + '/events', { ...data, phase, version: incident.version });
      }
      onSave(saved);
    } catch (err) {
      setError({ message: err.message, status: err.status, payload: createPayload });
      setBusy(false);
    }
  }
  return (
    <Dialog title={heading} close={() => !busy && close()}>
      <form onSubmit={save}>
        {reviewing && (
          <div className="notice">
            <strong>Restoring {restoring}.</strong> Confirm only after checking recovery. This records
            the change in the simulation and never runs a repair.
          </div>
        )}
        {creating && (
          <label>
            Incident title
            <input
              required
              minLength={5}
              maxLength={90}
              value={title}
              autoFocus
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Seat holds timing out"
            />
          </label>
        )}
        <div className="form-row">
          <label>
            Owner
            <input
              required
              value={owner}
              minLength={2}
              maxLength={50}
              onChange={(e) => setOwner(e.target.value)}
              placeholder="Responder name"
            />
          </label>
          {!creating && (
            <label>
              Phase
              {failures.length ? (
                <select value={activePhase} onChange={(e) => setActivePhase(e.target.value)}>
                  <option>Investigating</option>
                  <option>Mitigating</option>
                </select>
              ) : (
                <select
                  value={phase}
                  disabled={incident.phase !== 'Monitoring'}
                  onChange={(e) => setResolve(e.target.value === 'Resolved')}
                >
                  <option>Monitoring</option>
                  {incident.phase === 'Monitoring' && <option>Resolved</option>}
                </select>
              )}
            </label>
          )}
        </div>
        <fieldset>
          <legend>{reviewing ? 'Still unavailable' : 'Failed services'}</legend>
          {reviewing && !failures.length && <p>None. The incident will move to Monitoring.</p>}
          <div className="service-list">
            {services
              .filter((s) => !reviewing || failures.includes(s.id))
              .map((s) => (
                <label key={s.id}>
                  <input
                    type="checkbox"
                    disabled={reviewing}
                    checked={failures.includes(s.id)}
                    onChange={() => {
                      setResolve(false);
                      setFailures(toggle(failures, s.id));
                    }}
                  />
                  {s.name}
                </label>
              ))}
          </div>
          <small>
            {impact(failures).rate} blocked actions/h ·{' '}
            {creating
              ? 'Select at least one service.'
              : failures.length
                ? 'Only failed services should be checked.'
                : 'Monitor before resolving.'}
          </small>
        </fieldset>
        <label>
          {resolve ? 'How did you verify recovery?' : 'Timeline note'}
          <textarea
            required
            minLength={5}
            maxLength={500}
            rows={3}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={creating ? 'Describe the symptoms.' : 'What changed? What did you check?'}
          />
        </label>
        {error && (
          <div className="error" role="alert">
            {error.message}
            {updateConflict && (
              <button type="button" onClick={refresh}>
                Reload incident
              </button>
            )}
            {createConflict && (
              <button
                type="button"
                onClick={() => {
                  submission.current = null;
                  setError(null);
                }}
              >
                Start a new submission
              </button>
            )}
          </div>
        )}
        <div className="actions">
          <button className="btn" type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button className="btn primary" disabled={busy || updateConflict || createConflict}>
            {busy ? 'Saving…' : submitLabel}
            <ArrowRight size={16} />
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function Share({ incident, close }) {
  const [audience, setAudience] = useState('passengers');
  const [message, setMessage] = useState('');
  const field = useRef(null);
  const content = updateText(incident, audience);
  async function copy() {
    try {
      await navigator.clipboard.writeText(content);
      setMessage('Copied');
    } catch {
      field.current.focus();
      field.current.select();
      setMessage('Text selected. Use Ctrl+C or ⌘C to copy.');
    }
  }
  return (
    <Dialog title="Status update" close={close}>
      <div className="share">
        <p>
          Based on the last saved incident, excluding simulated repairs. Nothing is sent automatically.
        </p>
        <div className="switch">
          {['passengers', 'engineering'].map((value) => (
            <button
              key={value}
              aria-pressed={audience === value}
              onClick={() => {
                setMessage('');
                setAudience(value);
              }}
            >
              {value === 'passengers' ? 'Passengers' : 'Engineering'}
            </button>
          ))}
        </div>
        <textarea
          ref={field}
          aria-label="Status text"
          value={content}
          readOnly
          rows={audience === 'passengers' ? 6 : 11}
        />
        <div className="row">
          <small role="status">{message}</small>
          <button className="btn primary" onClick={copy}>
            {message === 'Copied' ? <Check size={16} /> : <Copy size={16} />}Copy text
          </button>
        </div>
      </div>
    </Dialog>
  );
}

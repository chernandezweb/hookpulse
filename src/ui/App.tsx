import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Github,
  Moon,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Terminal,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { Endpoint, SignatureStatus, WebhookEvent } from '../core/types';
import {
  clearEvents,
  createEndpoint,
  getEndpoint,
  listEvents,
  replayEvent,
  simulateWebhook,
  type SimulatorPreset,
} from './api';
import { getTurnstileToken } from './turnstileClient';

type InspectorTab = 'payload' | 'headers' | 'security' | 'replays';
type FilterStatus = 'all' | SignatureStatus;

const SLUG_STORAGE_KEY = 'hookpulse_active_slug';
const THEME_STORAGE_KEY = 'hookpulse_theme';

function prettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw || '(empty body)';
  }
}

function extractEventType(ev: WebhookEvent): string {
  if (ev.headers['x-hookpulse-event']) return ev.headers['x-hookpulse-event'];
  try {
    const parsed = JSON.parse(ev.rawBody) as { type?: string; event?: string };
    return parsed.type || parsed.event || 'webhook.received';
  } catch {
    return 'webhook.received';
  }
}

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'light' ? 'light' : 'dark';
  });

  const [endpoint, setEndpoint] = useState<Endpoint | null>(null);
  const [events, setEvents] = useState<WebhookEvent[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('payload');
  const [filterStatus, setFilterStatus] = useState<FilterStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [showSecret, setShowSecret] = useState(false);
  const [autoPoll, setAutoPoll] = useState(true);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [toast, setToast] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  const defaultSinkUrl = useMemo(() => `${window.location.origin}/api/echo-sink?mode=ok`, []);
  const [replayTarget, setReplayTarget] = useState<string>(defaultSinkUrl);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  const showToast = useCallback((kind: 'ok' | 'warn' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3600);
  }, []);

  const copyText = useCallback(async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      showToast('err', 'Clipboard access unavailable');
    }
  }, [showToast]);

  const refreshEvents = useCallback(async (slug: string, selectNewest = false) => {
    const list = await listEvents(slug);
    setEvents(list);
    setSelectedEventId((prev) => {
      if (selectNewest && list[0]) return list[0].id;
      if (prev && list.some((e) => e.id === prev)) return prev;
      return list[0]?.id ?? null;
    });
  }, []);

  // Bootstrap or restore endpoint from URL hash / localStorage
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const params = new URLSearchParams(window.location.search);
        const slugFromUrl = params.get('inbox');
        const savedSlug = slugFromUrl || localStorage.getItem(SLUG_STORAGE_KEY);

        let ep: Endpoint;
        if (savedSlug) {
          try {
            ep = await getEndpoint(savedSlug);
          } catch {
            const token = await getTurnstileToken('create_inbox');
            ep = await createEndpoint('Default Inbox', token);
          }
        } else {
          const token = await getTurnstileToken('create_inbox');
          ep = await createEndpoint('Default Inbox', token);
        }

        if (cancelled) return;
        setEndpoint(ep);
        localStorage.setItem(SLUG_STORAGE_KEY, ep.slug);
        await refreshEvents(ep.slug, true);
      } catch (err) {
        if (!cancelled) {
          showToast('err', err instanceof Error ? err.message : 'Failed to initialize inbox');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [refreshEvents, showToast]);

  // Live polling every 4s when enabled
  useEffect(() => {
    if (!endpoint || !autoPoll) return;
    const id = window.setInterval(() => {
      refreshEvents(endpoint.slug).catch(() => {});
    }, 4000);
    return () => window.clearInterval(id);
  }, [endpoint, autoPoll, refreshEvents]);

  const handleNewInbox = async () => {
    setBusyAction('new-inbox');
    try {
      const token = await getTurnstileToken('create_inbox');
      const ep = await createEndpoint('Webhook Inbox', token);
      setEndpoint(ep);
      setEvents([]);
      setSelectedEventId(null);
      localStorage.setItem(SLUG_STORAGE_KEY, ep.slug);
      showToast('ok', `Provisioned new inbox ${ep.slug}`);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to create inbox');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSimulate = async (preset: SimulatorPreset) => {
    if (!endpoint) return;
    setBusyAction(`sim-${preset}`);
    try {
      const res = await simulateWebhook(endpoint.slug, preset);
      await refreshEvents(endpoint.slug, true);
      if (res.deduplicated) {
        showToast('warn', `Idempotency hit (200 OK): duplicate key deduplicated -> existing event ${res.event.id.slice(0, 8)}`);
      } else if (res.event.signatureStatus === 'invalid') {
        showToast('warn', 'Captured tampered webhook — HMAC-SHA256 verification flagged INVALID');
      } else {
        showToast('ok', `Captured verified webhook (${extractEventType(res.event)})`);
      }
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to send test webhook');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReplay = async () => {
    if (!selectedEvent || !endpoint) return;
    setBusyAction('replay');
    try {
      const attempt = await replayEvent(selectedEvent.id, replayTarget);
      await refreshEvents(endpoint.slug);
      setInspectorTab('replays');
      if (attempt.errorMessage) {
        showToast('err', `Replay error: ${attempt.errorMessage}`);
      } else if (attempt.responseStatus && attempt.responseStatus >= 200 && attempt.responseStatus < 300) {
        showToast('ok', `Replayed -> HTTP ${attempt.responseStatus} (${attempt.durationMs}ms)`);
      } else {
        showToast('warn', `Replayed -> HTTP ${attempt.responseStatus ?? 'ERR'} (${attempt.durationMs}ms)`);
      }
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Replay blocked or failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleClear = async () => {
    if (!endpoint) return;
    setBusyAction('clear');
    try {
      const { deleted } = await clearEvents(endpoint.slug);
      setEvents([]);
      setSelectedEventId(null);
      showToast('ok', `Cleared ${deleted} event${deleted === 1 ? '' : 's'}`);
    } catch (err) {
      showToast('err', err instanceof Error ? err.message : 'Failed to clear inbox');
    } finally {
      setBusyAction(null);
    }
  };

  const filteredEvents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return events.filter((ev) => {
      if (filterStatus !== 'all' && ev.signatureStatus !== filterStatus) return false;
      if (!q) return true;
      return (
        extractEventType(ev).toLowerCase().includes(q) ||
        ev.rawBody.toLowerCase().includes(q) ||
        (ev.idempotencyKey ?? '').toLowerCase().includes(q) ||
        ev.id.toLowerCase().includes(q)
      );
    });
  }, [events, filterStatus, searchQuery]);

  const selectedEvent = useMemo(
    () => events.find((e) => e.id === selectedEventId) ?? filteredEvents[0] ?? null,
    [events, filteredEvents, selectedEventId],
  );

  const hookUrl = endpoint ? `${window.location.origin}/hooks/${endpoint.slug}` : '';
  const curlSnippet = endpoint
    ? `curl -X POST "${hookUrl}" \\\n  -H "Content-Type: application/json" \\\n  -H "Idempotency-Key: demo-key-1" \\\n  -d '{"type":"order.created","amount":4900}'`
    : '';

  return (
    <div className="hp-shell">
      {/* TOP BAR */}
      <header className="hp-header">
        <div className="hp-brand">
          <span className="hp-logo-mark" aria-hidden="true">
            <Activity size={18} />
          </span>
          <div>
            <div className="hp-brand-name">HookPulse</div>
            <div className="hp-brand-sub">Webhook Inspector • HMAC-SHA256 • Replay Console</div>
          </div>
        </div>

        <div className="hp-header-actions">
          <button
            type="button"
            className={`hp-btn hp-btn-ghost ${autoPoll ? 'is-live' : ''}`}
            onClick={() => setAutoPoll((v) => !v)}
            title="Toggle 4-second live polling"
          >
            <span className={`hp-live-dot ${autoPoll ? 'active' : ''}`} aria-hidden="true" />
            <span>{autoPoll ? 'Live 4s' : 'Paused'}</span>
          </button>

          <button
            type="button"
            className="hp-btn hp-btn-ghost"
            onClick={() => endpoint && refreshEvents(endpoint.slug)}
            aria-label="Refresh events"
          >
            <RefreshCw size={15} />
            <span className="hp-hide-sm">Refresh</span>
          </button>

          <button
            type="button"
            className="hp-btn hp-btn-secondary"
            onClick={handleNewInbox}
            disabled={busyAction === 'new-inbox'}
          >
            <Plus size={15} />
            <span>New Inbox</span>
          </button>

          <button
            type="button"
            className="hp-icon-btn"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          </button>

          <a
            href="https://github.com/chernandezweb/hookpulse"
            target="_blank"
            rel="noreferrer"
            className="hp-icon-btn"
            aria-label="View source on GitHub"
          >
            <Github size={16} />
          </a>
        </div>
      </header>

      {/* ENDPOINT & SIMULATOR STRIP */}
      <section className="hp-toolbar" aria-label="Webhook endpoint and simulator">
        <div className="hp-endpoint-row">
          <div className="hp-field-group hp-url-group">
            <span className="hp-field-label">Ingest Endpoint (POST / PUT / PATCH)</span>
            <div className="hp-copy-box">
              <code className="hp-mono-truncate">{loading ? 'Provisioning PostgreSQL inbox...' : hookUrl}</code>
              <button
                type="button"
                className="hp-copy-btn"
                onClick={() => copyText('url', hookUrl)}
                disabled={!hookUrl}
              >
                {copiedKey === 'url' ? <Check size={14} /> : <Copy size={14} />}
                <span>{copiedKey === 'url' ? 'Copied' : 'Copy'}</span>
              </button>
              <button
                type="button"
                className="hp-copy-btn"
                onClick={() => copyText('curl', curlSnippet)}
                disabled={!curlSnippet}
                title="Copy cURL command"
              >
                {copiedKey === 'curl' ? <Check size={14} /> : <Terminal size={14} />}
                <span>{copiedKey === 'curl' ? 'Copied' : 'cURL'}</span>
              </button>
            </div>
          </div>

          <div className="hp-field-group hp-secret-group">
            <span className="hp-field-label">HMAC-SHA256 Signing Secret</span>
            <div className="hp-copy-box">
              <code className="hp-mono-truncate">
                {endpoint
                  ? showSecret
                    ? endpoint.signingSecret
                    : 'whsec_••••••••••••••••••••••••••••'
                  : '—'}
              </code>
              <button
                type="button"
                className="hp-copy-btn"
                onClick={() => setShowSecret((v) => !v)}
                aria-label={showSecret ? 'Hide signing secret' : 'Reveal signing secret'}
              >
                {showSecret ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
              <button
                type="button"
                className="hp-copy-btn"
                onClick={() => endpoint && copyText('secret', endpoint.signingSecret)}
                disabled={!endpoint}
              >
                {copiedKey === 'secret' ? <Check size={14} /> : <Copy size={14} />}
              </button>
            </div>
          </div>
        </div>

        <div className="hp-sim-row">
          <span className="hp-sim-label">
            <Send size={14} aria-hidden="true" />
            <span>1-Click Test Simulator:</span>
          </span>
          <div className="hp-sim-buttons">
            <button
              type="button"
              className="hp-sim-btn hp-sim-verified"
              onClick={() => handleSimulate('payment_succeeded')}
              disabled={!endpoint || busyAction !== null}
            >
              <ShieldCheck size={14} />
              <span>Signed Payment</span>
            </button>
            <button
              type="button"
              className="hp-sim-btn"
              onClick={() => handleSimulate('subscription_canceled')}
              disabled={!endpoint || busyAction !== null}
            >
              <CheckCircle2 size={14} />
              <span>Subscription Canceled</span>
            </button>
            <button
              type="button"
              className="hp-sim-btn hp-sim-invalid"
              onClick={() => handleSimulate('tampered_signature')}
              disabled={!endpoint || busyAction !== null}
            >
              <ShieldAlert size={14} />
              <span>Tampered Signature</span>
            </button>
            <button
              type="button"
              className="hp-sim-btn"
              onClick={() => handleSimulate('duplicate_key')}
              disabled={!endpoint || busyAction !== null}
              title="Click twice to see PostgreSQL Idempotency-Key deduplication in action"
            >
              <RotateCcw size={14} />
              <span>Duplicate Idempotency Key</span>
            </button>
          </div>
        </div>
      </section>

      {toast && (
        <div className={`hp-toast hp-toast-${toast.kind}`} role="status" aria-live="polite">
          {toast.kind === 'ok' && <CheckCircle2 size={16} />}
          {toast.kind === 'warn' && <AlertTriangle size={16} />}
          {toast.kind === 'err' && <XCircle size={16} />}
          <span>{toast.text}</span>
        </div>
      )}

      {/* SPLIT-PANE CONSOLE */}
      <main className="hp-workspace">
        {/* LEFT PANE: EVENT STREAM */}
        <aside className="hp-stream-pane" aria-label="Captured webhook events">
          <div className="hp-pane-header">
            <div className="hp-pane-title">
              <span>Event Stream</span>
              <span className="hp-count-pill">{filteredEvents.length}</span>
            </div>
            {events.length > 0 && (
              <button
                type="button"
                className="hp-text-danger-btn"
                onClick={handleClear}
                disabled={busyAction === 'clear'}
              >
                <Trash2 size={13} />
                <span>Clear</span>
              </button>
            )}
          </div>

          <div className="hp-stream-controls">
            <div className="hp-search-wrap">
              <Search size={14} className="hp-search-icon" aria-hidden="true" />
              <input
                type="search"
                className="hp-search-input"
                placeholder="Filter by event, payload, key..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="Search webhook events"
              />
            </div>
            <div className="hp-filter-pills" role="tablist" aria-label="Filter by signature status">
              {(['all', 'verified', 'invalid', 'unsigned'] as FilterStatus[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  role="tab"
                  aria-selected={filterStatus === st}
                  className={`hp-filter-pill ${filterStatus === st ? 'is-active' : ''}`}
                  onClick={() => setFilterStatus(st)}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          <div className="hp-event-list">
            {filteredEvents.length === 0 ? (
              <div className="hp-empty-stream">
                <Activity size={28} className="hp-empty-icon" />
                <p>No webhook events captured yet.</p>
                <span>
                  Click <strong>Signed Payment</strong> above or send a <code>POST</code> request to your endpoint URL.
                </span>
              </div>
            ) : (
              filteredEvents.map((ev) => {
                const isSelected = selectedEvent?.id === ev.id;
                return (
                  <button
                    key={ev.id}
                    type="button"
                    className={`hp-event-row ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => setSelectedEventId(ev.id)}
                  >
                    <div className="hp-event-row-top">
                      <span className="hp-method-badge">{ev.method}</span>
                      <span className="hp-event-type">{extractEventType(ev)}</span>
                      <span className="hp-event-time">{formatTime(ev.receivedAt)}</span>
                    </div>
                    <div className="hp-event-row-bottom">
                      <span className={`hp-sig-badge sig-${ev.signatureStatus}`}>
                        {ev.signatureStatus}
                      </span>
                      {ev.idempotencyKey && (
                        <span className="hp-meta-chip" title="Idempotency-Key">
                          key: {ev.idempotencyKey.slice(0, 14)}
                        </span>
                      )}
                      {(ev.replays?.length ?? 0) > 0 && (
                        <span className="hp-meta-chip">
                          ↻ {ev.replays?.length}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* RIGHT PANE: EVENT INSPECTOR & REPLAY */}
        <section className="hp-inspector-pane" aria-label="Webhook event inspector">
          {!selectedEvent ? (
            <div className="hp-empty-inspector">
              <ShieldCheck size={36} className="hp-empty-icon" />
              <h2>Select or Simulate a Webhook Event</h2>
              <p>
                Inspect formatted JSON payloads, HTTP headers, constant-time HMAC-SHA256 verification results,
                and replay events with SSRF protection.
              </p>
            </div>
          ) : (
            <>
              <div className="hp-inspector-head">
                <div>
                  <div className="hp-inspector-title-row">
                    <span className="hp-method-badge">{selectedEvent.method}</span>
                    <h2>{extractEventType(selectedEvent)}</h2>
                    <span className={`hp-sig-badge sig-${selectedEvent.signatureStatus}`}>
                      {selectedEvent.signatureStatus}
                    </span>
                  </div>
                  <div className="hp-inspector-meta">
                    <span>ID: <code>{selectedEvent.id}</code></span>
                    <span>•</span>
                    <span>Received: {new Date(selectedEvent.receivedAt).toLocaleString()}</span>
                    {selectedEvent.idempotencyKey && (
                      <>
                        <span>•</span>
                        <span>Idempotency-Key: <code>{selectedEvent.idempotencyKey}</code></span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* REPLAY CONTROL BAR */}
              <div className="hp-replay-bar">
                <div className="hp-replay-input-row">
                  <label htmlFor="replay-url" className="hp-sr-only">Replay target URL</label>
                  <input
                    id="replay-url"
                    type="url"
                    className="hp-replay-input"
                    value={replayTarget}
                    onChange={(e) => setReplayTarget(e.target.value)}
                    placeholder="https://your-service.example.com/webhooks"
                  />
                  <button
                    type="button"
                    className="hp-btn hp-btn-primary"
                    onClick={handleReplay}
                    disabled={busyAction === 'replay'}
                  >
                    <RotateCcw size={15} />
                    <span>{busyAction === 'replay' ? 'Replaying...' : 'Replay Event'}</span>
                  </button>
                </div>
                <div className="hp-replay-presets">
                  <span>Quick targets:</span>
                  <button
                    type="button"
                    className="hp-mini-chip"
                    onClick={() => setReplayTarget(`${window.location.origin}/api/echo-sink?mode=ok`)}
                  >
                    200 OK Echo Sink
                  </button>
                  <button
                    type="button"
                    className="hp-mini-chip"
                    onClick={() => setReplayTarget(`${window.location.origin}/api/echo-sink?mode=fail`)}
                  >
                    503 Failure Sink
                  </button>
                  <button
                    type="button"
                    className="hp-mini-chip hp-mini-chip-danger"
                    onClick={() => setReplayTarget('https://169.254.169.254/latest/meta-data/')}
                    title="Demonstrates server-side SSRF guard blocking AWS metadata IPs"
                  >
                    Test SSRF Block (169.254.169.254)
                  </button>
                </div>
              </div>

              {/* INSPECTOR TABS */}
              <div className="hp-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={inspectorTab === 'payload'}
                  className={`hp-tab ${inspectorTab === 'payload' ? 'is-active' : ''}`}
                  onClick={() => setInspectorTab('payload')}
                >
                  JSON Payload
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={inspectorTab === 'headers'}
                  className={`hp-tab ${inspectorTab === 'headers' ? 'is-active' : ''}`}
                  onClick={() => setInspectorTab('headers')}
                >
                  Headers ({Object.keys(selectedEvent.headers).length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={inspectorTab === 'security'}
                  className={`hp-tab ${inspectorTab === 'security' ? 'is-active' : ''}`}
                  onClick={() => setInspectorTab('security')}
                >
                  Signature &amp; Security
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={inspectorTab === 'replays'}
                  className={`hp-tab ${inspectorTab === 'replays' ? 'is-active' : ''}`}
                  onClick={() => setInspectorTab('replays')}
                >
                  Replays ({selectedEvent.replays?.length ?? 0})
                </button>
              </div>

              {/* TAB PANEL */}
              <div className="hp-tab-body">
                {inspectorTab === 'payload' && (
                  <div className="hp-code-panel">
                    <div className="hp-code-header">
                      <span>{selectedEvent.contentType}</span>
                      <button
                        type="button"
                        className="hp-copy-btn"
                        onClick={() => copyText('payload', prettyJson(selectedEvent.rawBody))}
                      >
                        {copiedKey === 'payload' ? <Check size={14} /> : <Copy size={14} />}
                        <span>{copiedKey === 'payload' ? 'Copied' : 'Copy JSON'}</span>
                      </button>
                    </div>
                    <pre className="hp-code-block">{prettyJson(selectedEvent.rawBody)}</pre>
                  </div>
                )}

                {inspectorTab === 'headers' && (
                  <div className="hp-kv-table">
                    {Object.entries(selectedEvent.headers).map(([k, v]) => (
                      <div className="hp-kv-row" key={k}>
                        <span className="hp-kv-key">{k}</span>
                        <span className="hp-kv-val">{v}</span>
                      </div>
                    ))}
                  </div>
                )}

                {inspectorTab === 'security' && (
                  <div className="hp-security-panel">
                    <div className={`hp-security-banner sig-${selectedEvent.signatureStatus}`}>
                      {selectedEvent.signatureStatus === 'verified' ? (
                        <ShieldCheck size={20} />
                      ) : (
                        <ShieldAlert size={20} />
                      )}
                      <div>
                        <strong>Signature Status: {selectedEvent.signatureStatus.toUpperCase()}</strong>
                        <p>
                          {selectedEvent.signatureReason ||
                            'Verified using HMAC-SHA256 with constant-time comparison (crypto.timingSafeEqual) within the 5-minute replay tolerance window.'}
                        </p>
                      </div>
                    </div>

                    <div className="hp-kv-table">
                      <div className="hp-kv-row">
                        <span className="hp-kv-key">Header Checked</span>
                        <span className="hp-kv-val">
                          {selectedEvent.headers['x-hookpulse-signature'] ||
                            selectedEvent.headers['stripe-signature'] ||
                            '(none provided)'}
                        </span>
                      </div>
                      <div className="hp-kv-row">
                        <span className="hp-kv-key">Idempotency Key</span>
                        <span className="hp-kv-val">{selectedEvent.idempotencyKey || '(none)'}</span>
                      </div>
                      <div className="hp-kv-row">
                        <span className="hp-kv-key">Source IP</span>
                        <span className="hp-kv-val">{selectedEvent.sourceIp || 'n/a'}</span>
                      </div>
                    </div>
                  </div>
                )}

                {inspectorTab === 'replays' && (
                  <div className="hp-replays-list">
                    {!selectedEvent.replays || selectedEvent.replays.length === 0 ? (
                      <p className="hp-muted-note">
                        No replay attempts yet. Use the Replay bar above to forward this payload to the Echo Sink or any public HTTPS URL.
                      </p>
                    ) : (
                      selectedEvent.replays.map((attempt) => (
                        <div className="hp-replay-card" key={attempt.id}>
                          <div className="hp-replay-card-head">
                            <span
                              className={`hp-status-code ${
                                attempt.responseStatus && attempt.responseStatus < 300
                                  ? 'status-ok'
                                  : 'status-err'
                              }`}
                            >
                              {attempt.responseStatus ? `HTTP ${attempt.responseStatus}` : 'NETWORK ERR'}
                            </span>
                            <code className="hp-mono-truncate">{attempt.targetUrl}</code>
                            <span className="hp-event-time">{attempt.durationMs}ms</span>
                          </div>
                          <pre className="hp-replay-snippet">
                            {attempt.errorMessage || prettyJson(attempt.responseSnippet)}
                          </pre>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      </main>
    </div>
  );
}

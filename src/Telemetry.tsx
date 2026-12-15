import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, BarChart3, MessageCircle, RefreshCw } from 'lucide-react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { formatTelemetryTimestamp, type AiTelemetrySummary } from './telemetryTypes'

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Could not load AI assistant telemetry.'
}

function Telemetry() {
  const [session, setSession] = useState<Session | null>(null)
  const [authReady, setAuthReady] = useState(!supabase)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [forbidden, setForbidden] = useState(false)
  const [telemetry, setTelemetry] = useState<AiTelemetrySummary | null>(null)

  useEffect(() => {
    if (!supabase) return
    let active = true

    void supabase.auth.getSession().then(({ data }) => {
      if (!active) return
      setSession(data.session)
      setAuthReady(true)
    })

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return
      setSession(nextSession)
      setAuthReady(true)
    })

    return () => {
      active = false
      subscription.subscription.unsubscribe()
    }
  }, [])

  const loadTelemetry = useCallback(async (accessToken: string) => {
    setLoading(true)
    setError('')
    setForbidden(false)
    try {
      const response = await fetch('/api/admin-telemetry', {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (response.status === 403) {
        setForbidden(true)
        setTelemetry(null)
        return
      }
      const result = await response.json() as { error?: string; aiTelemetry?: AiTelemetrySummary }
      if (!response.ok) throw new Error(result.error ?? 'Could not load AI assistant telemetry.')
      setTelemetry(result.aiTelemetry ?? null)
    } catch (loadError: unknown) {
      setError(errorMessage(loadError))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!session) {
      setTelemetry(null)
      setForbidden(false)
      setError('')
      return
    }
    void loadTelemetry(session.access_token)
  }, [loadTelemetry, session])

  return <div className="messages-shell">
    <header className="topbar">
      <a className="brand" href="/" aria-label="Eastside FC season dashboard">
        <img className="brand-logo" src="/eastside-fc-wordmark.png" alt="Eastside FC" />
        <span className="brand-label"><small>Season tracker</small></span>
      </a>
      <div className="topbar-actions">
        <a className="source-link" href="/"><ArrowLeft size={14} />Season dashboard</a>
        <a className="source-link messages-tab-link" href="/?view=messages">
          <MessageCircle size={14} />Team messages <span className="beta-label">BETA</span>
        </a>
      </div>
    </header>

    <main className="messages-page telemetry-page">
      <section className="messages-title">
        <div>
          <div className="eyebrow"><span />AI ASSISTANT <b>·</b> ADMIN TELEMETRY</div>
          <h1>Telemetry</h1>
          <p>Distinct anonymous browser IDs using Jonas. No questions, responses, or personal details are stored.</p>
        </div>
        <BarChart3 size={25} aria-hidden="true" />
      </section>

      {!supabase ? <section className="panel messages-access-panel">
        <h2>Telemetry is not configured yet</h2>
        <p>Add <code>VITE_SUPABASE_URL</code>, <code>VITE_SUPABASE_PUBLISHABLE_KEY</code>, <code>SUPABASE_SERVICE_ROLE_KEY</code>, and <code>MESSAGES_ADMIN_EMAILS</code> to the environment.</p>
      </section> : !authReady ? <section className="panel messages-access-panel" role="status">
        <p>Checking sign-in…</p>
      </section> : !session ? <section className="panel messages-access-panel">
        <h2>Admin sign-in required</h2>
        <p>Sign in with an administrator account on the Team messages page to view AI assistant telemetry.</p>
        <a className="messages-primary-button" href="/?view=messages">Go to Team messages to sign in</a>
      </section> : forbidden ? <section className="panel messages-access-panel">
        <h2>Administrator access required</h2>
        <p><strong>{session.user.email ?? 'This account'}</strong> is not in <code>MESSAGES_ADMIN_EMAILS</code>.</p>
      </section> : <>
        <div className="telemetry-toolbar">
          {error && <p className="messages-inline-error" role="alert">{error}</p>}
          <button
            className="messages-secondary-button"
            type="button"
            disabled={loading}
            onClick={() => void loadTelemetry(session.access_token)}
          >
            <RefreshCw size={14} className={loading ? 'telemetry-spin' : undefined} />
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>

        {loading && !telemetry ? <section className="panel messages-access-panel" role="status">
          <p>Loading AI assistant telemetry…</p>
        </section> : telemetry && !telemetry.tableReady ? <section className="panel messages-access-panel">
          <h2>Telemetry table not initialized</h2>
          <p>Run <code>supabase/enable-ai-telemetry.sql</code> once in your Supabase SQL Editor to create <code>public.ai_assistant_users</code>.</p>
        </section> : telemetry ? <>
          <section className="metric-grid telemetry-metric-grid" aria-label="AI assistant usage summary">
            <article className="metric-card primary-metric">
              <span>DISTINCT USERS</span>
              <strong>{telemetry.distinctUsers}</strong>
              <small>Unique anonymous browsers</small>
            </article>
            <article className="metric-card">
              <span>ACTIVE (7 DAYS)</span>
              <strong>{telemetry.activeLast7Days}</strong>
              <small>Distinct users last 7d</small>
            </article>
            <article className="metric-card">
              <span>ACTIVE (30 DAYS)</span>
              <strong>{telemetry.activeLast30Days}</strong>
              <small>Distinct users last 30d</small>
            </article>
            <article className="metric-card">
              <span>TOTAL REQUESTS</span>
              <strong>{telemetry.totalRequests}</strong>
              <small>Last used: {formatTelemetryTimestamp(telemetry.lastUsedAt)}</small>
            </article>
          </section>

          <section className="panel telemetry-clients-panel">
            <div className="section-heading">
              <div>
                <h2>Recent anonymous clients</h2>
                <p>Up to 200 most recently active browser IDs (truncated prefix only).</p>
              </div>
              <span className="section-count">{telemetry.clients.length} SHOWN</span>
            </div>
            {telemetry.clients.length ? (
              <div className="table-scroll">
                <table className="splits-table telemetry-table">
                  <thead>
                    <tr>
                      <th>CLIENT PREFIX</th>
                      <th>FIRST SEEN</th>
                      <th>LAST SEEN</th>
                      <th>REQUESTS</th>
                    </tr>
                  </thead>
                  <tbody>
                    {telemetry.clients.map((client) => (
                      <tr key={client.clientIdPrefix + client.firstSeenAt}>
                        <td><code>{client.clientIdPrefix}…</code></td>
                        <td>{formatTelemetryTimestamp(client.firstSeenAt)}</td>
                        <td>{formatTelemetryTimestamp(client.lastSeenAt)}</td>
                        <td>{client.requestCount}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="empty-row">No AI assistant requests recorded yet.</p>
            )}
          </section>
        </> : null}
      </>}
    </main>
  </div>
}

export default Telemetry

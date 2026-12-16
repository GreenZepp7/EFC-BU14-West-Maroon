import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, BarChart3, MessageCircle, RefreshCw, Settings } from 'lucide-react'
import type { Session } from '@supabase/supabase-js'
import type { Database } from './database.types'
import LoadingScreen from './LoadingScreen'
import { supabase } from './supabase'
import {
  formatDashboardDay,
  formatTelemetryTimestamp,
  readJsonResponse,
  type AiTelemetrySummary,
  type DashboardVisitorSummary,
} from './telemetryTypes'

type Member = Database['public']['Tables']['beta_members']['Row']
type MemberRole = Member['role']
const memberRoles: MemberRole[] = ['parent', 'coach', 'player']

type AdminStatus = 'checking' | 'allowed' | 'forbidden' | 'error'

function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Could not load admin settings.'
}

function Admin() {
  const [session, setSession] = useState<Session | null>(null)
  const [authReady, setAuthReady] = useState(!supabase)
  const [adminStatus, setAdminStatus] = useState<AdminStatus>('checking')
  const [members, setMembers] = useState<Member[]>([])
  const [telemetry, setTelemetry] = useState<AiTelemetrySummary | null>(null)
  const [dashboardVisitors, setDashboardVisitors] = useState<DashboardVisitorSummary | null>(null)
  const [loading, setLoading] = useState(false)
  const [actionId, setActionId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [telemetryError, setTelemetryError] = useState('')
  const [dashboardVisitorsError, setDashboardVisitorsError] = useState('')
  const loadId = useRef(0)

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

  const loadAdminData = useCallback(async (accessToken: string) => {
    const currentLoadId = ++loadId.current
    setLoading(true)
    setError('')
    setTelemetryError('')
    setDashboardVisitorsError('')
    setAdminStatus('checking')
    try {
      const response = await fetch('/api/admin-members', {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (currentLoadId !== loadId.current) return
      if (response.status === 403) {
        setAdminStatus('forbidden')
        setMembers([])
        setTelemetry(null)
        setDashboardVisitors(null)
        return
      }
      if (response.status === 401) {
        setAdminStatus('error')
        setError('Your sign-in has expired. Sign in again to access admin settings.')
        setMembers([])
        setTelemetry(null)
        setDashboardVisitors(null)
        return
      }
      const result = await readJsonResponse<{ error?: string; members?: Member[] }>(
        response,
        'Could not load messaging access.',
      )
      if (currentLoadId !== loadId.current) return
      setMembers(result.members ?? [])

      try {
        const telemetryResponse = await fetch('/api/admin-telemetry', {
          headers: { Authorization: `Bearer ${accessToken}` },
        })
        if (currentLoadId !== loadId.current) return
        const telemetryResult = await readJsonResponse<{
          error?: string
          aiTelemetry?: AiTelemetrySummary
          dashboardVisitors?: DashboardVisitorSummary | null
          dashboardVisitorsError?: string | null
        }>(
          telemetryResponse,
          'Could not load AI assistant telemetry.',
        )
        if (currentLoadId !== loadId.current) return
        setTelemetry(telemetryResult.aiTelemetry ?? null)
        setDashboardVisitors(telemetryResult.dashboardVisitors ?? null)
        setDashboardVisitorsError(telemetryResult.dashboardVisitorsError ?? '')
      } catch (telemetryLoadError: unknown) {
        if (currentLoadId !== loadId.current) return
        setTelemetryError(errorText(telemetryLoadError))
        setTelemetry(null)
        setDashboardVisitors(null)
        setDashboardVisitorsError(errorText(telemetryLoadError))
      }
      if (currentLoadId === loadId.current) setAdminStatus('allowed')
    } catch (loadError: unknown) {
      if (currentLoadId !== loadId.current) return
      setError(errorText(loadError))
      setAdminStatus('error')
    } finally {
      if (currentLoadId === loadId.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!session) {
      loadId.current += 1
      setAdminStatus('checking')
      setMembers([])
      setTelemetry(null)
      setDashboardVisitors(null)
      setError('')
      setTelemetryError('')
      setDashboardVisitorsError('')
      return
    }
    void loadAdminData(session.access_token)
  }, [loadAdminData, session])

  async function updateMember(userId: string, role: MemberRole, active: boolean) {
    if (!session || actionId) return
    setActionId(userId)
    setError('')
    try {
      const response = await fetch('/api/admin-members', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ user_id: userId, role, active }),
      })
      const result = await readJsonResponse<{ error?: string; member?: Member }>(
        response,
        'Could not update messaging access.',
      )
      if (!result.member) throw new Error('Could not update messaging access.')
      setMembers((current) => current.map((member) => member.user_id === userId ? result.member! : member))
    } catch (updateError: unknown) {
      setError(errorText(updateError))
    } finally {
      setActionId(null)
    }
  }

  if (supabase && (!authReady || (session && adminStatus === 'checking'))) {
    return <LoadingScreen label="Loading admin settings" />
  }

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

    <main className="messages-page admin-page">
      <section className="messages-title">
        <div>
          <div className="eyebrow"><span />SEASON TRACKER <b>·</b> ADMINISTRATION</div>
          <h1>Settings</h1>
          <p>Manage team messaging access and review AI assistant telemetry.</p>
        </div>
        <Settings size={25} aria-hidden="true" />
      </section>

      {!supabase ? <section className="panel messages-access-panel">
        <h2>Admin settings are not configured</h2>
        <p>Configure Supabase sign-in and the administrator email list to access this panel.</p>
      </section> : !session ? <section className="panel messages-access-panel">
        <h2>Admin sign-in required</h2>
        <p>Sign in with an administrator account on the Team messages page to access settings.</p>
        <a className="messages-primary-button" href="/?view=messages">Go to Team messages to sign in</a>
      </section> : adminStatus === 'checking' ? <section className="panel messages-access-panel" role="status">
        <p>Checking administrator access…</p>
      </section> : adminStatus === 'forbidden' ? <section className="panel messages-access-panel">
        <h2>Administrator access required</h2>
        <p><strong>{session.user.email ?? 'This account'}</strong> is not authorized to access this panel.</p>
      </section> : adminStatus === 'error' ? <section className="panel messages-access-panel">
        <h2>Could not verify administrator access</h2>
        {error && <p className="messages-inline-error" role="alert">{error}</p>}
        <button className="messages-secondary-button" type="button" disabled={loading}
          onClick={() => void loadAdminData(session.access_token)}>
          <RefreshCw size={14} className={loading ? 'telemetry-spin' : undefined} />
          {loading ? 'Checking…' : 'Try again'}
        </button>
      </section> : <>
        <div className="admin-page-toolbar">
          {error && <p className="messages-inline-error" role="alert">{error}</p>}
          <button
            className="messages-secondary-button"
            type="button"
            disabled={loading}
            onClick={() => void loadAdminData(session.access_token)}
          >
            <RefreshCw size={14} className={loading ? 'telemetry-spin' : undefined} />
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>

        <section className="panel admin-section">
          <div className="section-heading">
            <div>
              <h2>AI assistant telemetry</h2>
              <p>Distinct anonymous browser IDs using Jonas. No questions or responses are stored.</p>
            </div>
            <BarChart3 size={20} aria-hidden="true" />
          </div>
          {telemetryError && <p className="messages-inline-error" role="alert">{telemetryError}</p>}
          {loading && !telemetry ? <p role="status">Loading telemetry…</p> : telemetry && !telemetry.tableReady ? (
            <p>Run <code>supabase/enable-ai-telemetry.sql</code> in the Supabase SQL Editor to enable AI assistant telemetry.</p>
          ) : telemetry ? <>
            <section className="metric-grid telemetry-metric-grid" aria-label="AI assistant usage summary">
              <article className="metric-card primary-metric">
                <span>DISTINCT USERS</span><strong>{telemetry.distinctUsers}</strong><small>Unique anonymous browsers</small>
              </article>
              <article className="metric-card">
                <span>ACTIVE (7 DAYS)</span><strong>{telemetry.activeLast7Days}</strong><small>Distinct users last 7d</small>
              </article>
              <article className="metric-card">
                <span>ACTIVE (30 DAYS)</span><strong>{telemetry.activeLast30Days}</strong><small>Distinct users last 30d</small>
              </article>
              <article className="metric-card">
                <span>TOTAL REQUESTS</span><strong>{telemetry.totalRequests}</strong>
                <small>Last used: {formatTelemetryTimestamp(telemetry.lastUsedAt)}</small>
              </article>
            </section>
            <section className="telemetry-clients-panel">
              <div className="section-heading">
                <div><h3>Recent anonymous clients</h3><p>Up to 200 most recently active browser IDs (truncated prefix only).</p></div>
                <span className="section-count">{telemetry.clients.length} SHOWN</span>
              </div>
              {telemetry.clients.length ? <div className="table-scroll">
                <table className="splits-table telemetry-table">
                  <thead><tr><th>CLIENT PREFIX</th><th>FIRST SEEN</th><th>LAST SEEN</th><th>REQUESTS</th></tr></thead>
                  <tbody>{telemetry.clients.map((client) => <tr key={client.clientIdPrefix + client.firstSeenAt}>
                    <td><code>{client.clientIdPrefix}…</code></td>
                    <td>{formatTelemetryTimestamp(client.firstSeenAt)}</td>
                    <td>{formatTelemetryTimestamp(client.lastSeenAt)}</td>
                    <td>{client.requestCount}</td>
                  </tr>)}</tbody>
                </table>
              </div> : <p className="empty-row">No AI assistant requests recorded yet.</p>}
            </section>
          </> : !telemetryError ? <p>Telemetry summary unavailable.</p> : null}
        </section>

        <section className="panel admin-section">
          <div className="section-heading">
            <div>
              <h2>Season dashboard visits</h2>
              <p>Distinct anonymous browsers per Pacific calendar day. Today’s count is still in progress.</p>
            </div>
            <BarChart3 size={20} aria-hidden="true" />
          </div>
          {dashboardVisitorsError && <p className="messages-inline-error" role="alert">{dashboardVisitorsError}</p>}
          {loading && !dashboardVisitors ? <p role="status">Loading dashboard analytics…</p>
            : dashboardVisitors && !dashboardVisitors.tableReady ? (
              <p>Run <code>supabase/enable-dashboard-telemetry.sql</code> in the Supabase SQL Editor to enable daily dashboard analytics.</p>
            ) : dashboardVisitors?.dailyCounts.length ? <div className="table-scroll">
              <table className="splits-table dashboard-visitors-table">
                <thead><tr><th>DAY (PACIFIC)</th><th>DISTINCT BROWSERS</th></tr></thead>
                <tbody>{dashboardVisitors.dailyCounts.map((count) => <tr key={count.day}>
                  <td>{formatDashboardDay(count.day)}</td>
                  <td>{count.distinctUsers}</td>
                </tr>)}</tbody>
              </table>
            </div> : dashboardVisitors?.tableReady ? <p className="empty-row">No dashboard visits recorded yet.</p>
              : !dashboardVisitorsError ? <p>Dashboard analytics unavailable.</p> : null}
        </section>

        <section className="panel admin-section">
          <div className="section-heading">
            <div><h2>Messaging access</h2><p>Approve a signed-in user as a parent, coach, or player, or change/revoke their access.</p></div>
          </div>
          {loading && !members.length ? <p role="status">Loading accounts…</p> : members.length ? members.map((candidate) =>
            <div className="messages-admin-member" key={candidate.user_id}>
              <div>
                <strong>{candidate.display_name}</strong>
                <span>{candidate.email ?? 'No email'} · {candidate.active ? candidate.role : 'Pending'}</span>
              </div>
              {candidate.active ? <>
                {memberRoles.filter((role) => role !== candidate.role).map((role) => <button
                  className="messages-secondary-button" type="button" key={role} disabled={actionId !== null}
                  onClick={() => void updateMember(candidate.user_id, role, true)}>
                  Make {role}
                </button>)}
                <button className="messages-secondary-button" type="button" disabled={actionId !== null}
                  onClick={() => void updateMember(candidate.user_id, candidate.role, false)}>
                  Revoke
                </button>
              </> : memberRoles.map((role) => <button className="messages-primary-button" type="button" key={role}
                disabled={actionId !== null}
                onClick={() => void updateMember(candidate.user_id, role, true)}>
                Approve {role}
              </button>)}
            </div>
          ) : !loading ? <p>No signed-in users yet.</p> : null}
        </section>
      </>}
    </main>
  </div>
}

export default Admin

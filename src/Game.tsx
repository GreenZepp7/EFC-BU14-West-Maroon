import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, Eye, Gamepad2, Goal, RefreshCw, Shield, Users, X } from 'lucide-react'
import type { Session } from '@supabase/supabase-js'
import type { Database } from './database.types'
import LoadingScreen from './LoadingScreen'
import { supabase } from './supabase'
import { readJsonResponse } from './telemetryTypes'

type Member = Pick<Database['public']['Tables']['beta_members']['Row'], 'user_id' | 'display_name'>
type TeamRosterEntry = { userId: string; displayName: string; slot: number }
type GameTeam = Database['public']['Tables']['game_teams']['Row'] & { roster: TeamRosterEntry[] }
type GamePlayer = TeamRosterEntry & { teamId: string; x: number; y: number }
type GameState = { players: GamePlayer[]; ballCarrierId: string }
type GameChallenge = {
  id: string
  teamId: string
  teamName: string
  rosterCount: number
  createdAt: string
}
type GameMatch = {
  id: string
  teamA: string
  teamB: string | null
  teamAName: string
  teamBName: string | null
  status: 'open' | 'active' | 'finished'
  turnIndex: number
  scoreA: number
  scoreB: number
  state: GameState | null
  currentTurnUserId: string | null
  currentTurnName: string | null
  lastEvent: string
  updatedAt: string
}
type GameSnapshot = {
  error?: string
  member: Member
  team: GameTeam | null
  challenges: GameChallenge[]
  matches: GameMatch[]
}
type GameMove =
  | { type: 'move'; x: number; y: number }
  | { type: 'pass'; targetUserId: string }
  | { type: 'tackle' }
  | { type: 'hold' }
  | { type: 'shoot' }
type GameRequest =
  | { action: 'create_team'; name: string }
  | { action: 'join_team'; inviteCode: string }
  | { action: 'leave_team' }
  | { action: 'create_match' }
  | { action: 'accept_match'; matchId: string }
  | { action: 'play'; matchId: string; move: GameMove }

const positionNames = ['Goalkeeper', 'Left back', 'Right back', 'Midfielder', 'Forward']
const fieldWidth = 7
const fieldHeight = 13
const initialPreviewMatch: GameMatch = {
  id: 'preview-match',
  teamA: 'maroon-fc',
  teamB: 'northside-blue',
  teamAName: 'Maroon FC',
  teamBName: 'Northside Blue',
  status: 'active',
  turnIndex: 8,
  scoreA: 1,
  scoreB: 0,
  state: {
    ballCarrierId: 'preview-you',
    players: [
      { userId: 'preview-you', displayName: 'You', slot: 4, teamId: 'maroon-fc', x: 3, y: 3 },
      { userId: 'preview-maroon-1', displayName: 'Alex', slot: 0, teamId: 'maroon-fc', x: 3, y: 11 },
      { userId: 'preview-maroon-2', displayName: 'Jordan', slot: 1, teamId: 'maroon-fc', x: 1, y: 8 },
      { userId: 'preview-maroon-3', displayName: 'Riley', slot: 2, teamId: 'maroon-fc', x: 5, y: 8 },
      { userId: 'preview-maroon-4', displayName: 'Taylor', slot: 3, teamId: 'maroon-fc', x: 3, y: 6 },
      { userId: 'preview-blue-1', displayName: 'Blue 1', slot: 0, teamId: 'northside-blue', x: 3, y: 1 },
      { userId: 'preview-blue-2', displayName: 'Blue 2', slot: 1, teamId: 'northside-blue', x: 1, y: 4 },
      { userId: 'preview-blue-3', displayName: 'Blue 3', slot: 2, teamId: 'northside-blue', x: 5, y: 4 },
      { userId: 'preview-blue-4', displayName: 'Blue 4', slot: 3, teamId: 'northside-blue', x: 2, y: 6 },
      { userId: 'preview-blue-5', displayName: 'Blue 5', slot: 4, teamId: 'northside-blue', x: 4, y: 6 },
    ],
  },
  currentTurnUserId: 'preview-you',
  currentTurnName: 'You',
  lastEvent: 'Maroon FC moved into the attacking half.',
  updatedAt: '',
}

function previewTurnPlayer(match: GameMatch) {
  const teamId = match.turnIndex % 2 === 0 ? match.teamA : match.teamB
  const roster = match.state?.players
    .filter((player) => player.teamId === teamId)
    .sort((left, right) => left.slot - right.slot) ?? []
  return roster.length ? roster[Math.floor(match.turnIndex / 2) % roster.length] : undefined
}

function applyPreviewMove(match: GameMatch, move: GameMove): GameMatch {
  const state = match.state
  const actor = previewTurnPlayer(match)
  if (!state || !actor || match.status !== 'active') return match

  let nextState = state
  let scoreA = match.scoreA
  let scoreB = match.scoreB
  let status: GameMatch['status'] = match.status
  let lastEvent: string

  switch (move.type) {
    case 'move': {
      const adjacent = distance(actor.x, actor.y, move.x, move.y) === 1
      const occupied = state.players.some((player) => player.x === move.x && player.y === move.y)
      if (!adjacent || occupied) return match
      nextState = {
        ...state,
        players: state.players.map((player) => player.userId === actor.userId
          ? { ...player, x: move.x, y: move.y }
          : player),
      }
      lastEvent = `${actor.displayName} moved.`
      break
    }
    case 'pass': {
      const target = state.players.find((player) => player.userId === move.targetUserId)
      if (state.ballCarrierId !== actor.userId || !target || target.teamId !== actor.teamId
        || distance(actor.x, actor.y, target.x, target.y) > 4) return match
      nextState = { ...state, ballCarrierId: target.userId }
      lastEvent = `${actor.displayName} passed to ${target.displayName}.`
      break
    }
    case 'tackle': {
      const carrier = state.players.find((player) => player.userId === state.ballCarrierId)
      if (!carrier || carrier.teamId === actor.teamId
        || distance(actor.x, actor.y, carrier.x, carrier.y) !== 1) return match
      nextState = { ...state, ballCarrierId: actor.userId }
      lastEvent = `${actor.displayName} won the ball with a tackle.`
      break
    }
    case 'hold':
      lastEvent = `${actor.displayName} held position.`
      break
    case 'shoot': {
      if (state.ballCarrierId !== actor.userId) return match
      const goalY = actor.teamId === match.teamA ? 0 : fieldHeight - 1
      const shotDistance = distance(actor.x, actor.y, Math.floor(fieldWidth / 2), goalY)
      if (shotDistance > 4) return match
      if (Math.random() < Math.max(0.2, 0.72 - shotDistance * 0.12)) {
        if (actor.teamId === match.teamA) scoreA += 1
        else scoreB += 1
        status = scoreA >= 3 || scoreB >= 3 ? 'finished' : match.status
        const concedingTeamId = actor.teamId === match.teamA ? match.teamB : match.teamA
        const kickoffPlayer = state.players.find((player) => player.teamId === concedingTeamId && player.slot === 3)
          ?? state.players.find((player) => player.teamId === concedingTeamId)
        if (kickoffPlayer) nextState = { ...state, ballCarrierId: kickoffPlayer.userId }
        lastEvent = status === 'finished'
          ? `${actor.displayName} scored the winning goal.`
          : `${actor.displayName} scored! ${scoreA}–${scoreB}.`
      } else {
        const nearestOpponent = state.players
          .filter((player) => player.teamId !== actor.teamId)
          .sort((left, right) => distance(left.x, left.y, actor.x, actor.y)
            - distance(right.x, right.y, actor.x, actor.y))[0]
        if (!nearestOpponent) return match
        nextState = { ...state, ballCarrierId: nearestOpponent.userId }
        lastEvent = `${actor.displayName}'s shot was stopped by the defense.`
      }
      break
    }
  }

  const nextMatch = {
    ...match,
    state: nextState,
    scoreA,
    scoreB,
    status,
    lastEvent,
    turnIndex: status === 'finished' ? match.turnIndex : match.turnIndex + 1,
  }
  const nextPlayer = previewTurnPlayer(nextMatch)
  return { ...nextMatch, currentTurnUserId: nextPlayer?.userId ?? null, currentTurnName: nextPlayer?.displayName ?? null }
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.'
}

function distance(ax: number, ay: number, bx: number, by: number) {
  return Math.abs(ax - bx) + Math.abs(ay - by)
}

function Game() {
  const [session, setSession] = useState<Session | null>(null)
  const [authReady, setAuthReady] = useState(!supabase)
  const [snapshot, setSnapshot] = useState<GameSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [teamName, setTeamName] = useState('')
  const [inviteCode, setInviteCode] = useState('')
  const [forbidden, setForbidden] = useState(false)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewMatch, setPreviewMatch] = useState<GameMatch>(initialPreviewMatch)
  const requestId = useRef(0)

  useEffect(() => {
    if (!supabase) return
    let active = true
    void supabase.auth.getSession().then(({ data }) => {
      if (!active) return
      setSession(data.session)
      setAuthReady(true)
    }).catch((sessionError: unknown) => {
      if (!active) return
      setError(errorText(sessionError))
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

  const loadSnapshot = useCallback(async (accessToken: string, quiet = false) => {
    const currentRequestId = ++requestId.current
    if (!quiet) setLoading(true)
    try {
      const response = await fetch('/api/game', {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      if (currentRequestId !== requestId.current) return
      if (response.status === 403) {
        setForbidden(true)
        setSnapshot(null)
        return
      }
      const data = await readJsonResponse<GameSnapshot>(response, 'Could not load the tactical game.')
      if (currentRequestId !== requestId.current) return
      setSnapshot(data)
      setForbidden(false)
      setError('')
    } catch (loadError: unknown) {
      if (currentRequestId === requestId.current) setError(errorText(loadError))
    } finally {
      if (currentRequestId === requestId.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!session) {
      requestId.current += 1
      setSnapshot(null)
      setForbidden(false)
      setLoading(false)
      return
    }
    void loadSnapshot(session.access_token)
  }, [loadSnapshot, session])

  useEffect(() => {
    if (!session || !snapshot?.matches.some((match) => match.status === 'active')) return
    const interval = window.setInterval(() => {
      void loadSnapshot(session.access_token, true)
    }, 3500)
    return () => window.clearInterval(interval)
  }, [loadSnapshot, session, snapshot?.matches])

  const submit = useCallback(async (payload: GameRequest) => {
    if (!session || busy) return
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/game', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${session.access_token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      })
      await readJsonResponse<{ error?: string }>(response, 'Could not complete that game action.')
      await loadSnapshot(session.access_token, true)
    } catch (actionError: unknown) {
      setError(errorText(actionError))
    } finally {
      setBusy(false)
    }
  }, [busy, loadSnapshot, session])

  function createTeam(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void submit({ action: 'create_team', name: teamName })
  }

  function joinTeam(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void submit({ action: 'join_team', inviteCode })
  }

  const activeMatches = snapshot?.matches.filter((match) => match.status === 'active') ?? []
  const completedMatches = snapshot?.matches.filter((match) => match.status === 'finished') ?? []
  const isCaptain = Boolean(snapshot?.team && snapshot.team.captain_id === snapshot.member.user_id)

  return <div className="messages-shell">
    <header className="topbar">
      <a className="brand" href="/" aria-label="Eastside FC season dashboard">
        <img className="brand-logo" src="/eastside-fc-wordmark.png" alt="Eastside FC" />
        <span className="brand-label"><small>Season tracker</small></span>
      </a>
      <div className="topbar-actions">
        <a className="source-link" href="/"><ArrowLeft size={14} />Season dashboard</a>
        <a className="source-link" href="/?view=messages">Team messages</a>
      </div>
    </header>

    <main className="messages-page game-page">
      <section className="messages-title">
        <div>
          <div className="eyebrow"><span />TEAM TACTICS <b>·</b> TURN-BASED SOCCER</div>
          <h1>Tactical Soccer</h1>
          <p>Build a five-player side, challenge another team, and take turns on the pitch.</p>
        </div>
        <div className="game-title-actions">
          <button className="game-preview-toggle" type="button" aria-pressed={previewOpen}
            onClick={() => setPreviewOpen((open) => !open)}>
            {previewOpen ? <X size={14} /> : <Eye size={14} />}
            {previewOpen ? 'Close preview' : 'Preview match'}
          </button>
          <Gamepad2 size={26} aria-hidden="true" />
        </div>
      </section>

      {previewOpen && <GameMatchBoard
        match={previewMatch}
        userId={previewMatch.currentTurnUserId ?? ''}
        busy={previewMatch.status === 'finished'}
        preview
        onMove={(move) => setPreviewMatch((current) => applyPreviewMove(current, move))}
        onReset={() => setPreviewMatch(initialPreviewMatch)}
      />}

      {!supabase ? <section className="panel messages-access-panel">
        <h2>Game access is not configured</h2>
        <p>Configure Supabase sign-in to play.</p>
      </section> : !authReady || loading ? <LoadingScreen label="Loading tactical soccer" />
        : !session ? <section className="panel messages-access-panel">
          <h2>Sign in to play</h2>
          <p>Approved team members can create or join a side and play private matches.</p>
          <a className="messages-primary-button" href="/?view=messages">Go to Team messages to sign in</a>
        </section> : forbidden ? <section className="panel messages-access-panel">
          <h2>Approved team members only</h2>
          <p>Ask a team administrator to approve your account before joining a game.</p>
        </section> : !snapshot ? <section className="panel messages-access-panel">
          <h2>Could not load the game</h2>
          <p>{error || 'The game data is unavailable.'}</p>
          <button className="messages-secondary-button" type="button" disabled={loading}
            onClick={() => void loadSnapshot(session.access_token)}>
            <RefreshCw size={14} className={loading ? 'telemetry-spin' : undefined} />
            {loading ? 'Retrying…' : 'Try again'}
          </button>
        </section> : <>
          {error && <p className="messages-inline-error game-page-error" role="alert">{error}</p>}

          {snapshot?.team ? <section className="panel game-team-panel">
            <div className="section-heading">
              <div>
                <div className="eyebrow"><span />YOUR SIDE</div>
                <h2>{snapshot.team.name}</h2>
                <p>Share this invite code with approved app members to fill your roster.</p>
              </div>
              <Users size={22} aria-hidden="true" />
            </div>
            <div className="game-team-code">
              <span>TEAM INVITE CODE</span>
              <code>{snapshot.team.invite_code}</code>
              <small>{snapshot.team.roster.length}/5 players</small>
            </div>
            <div className="game-roster">
              {snapshot.team.roster.map((player) => <div className="game-roster-row" key={player.userId}>
                <span className="game-player-number">{player.slot + 1}</span>
                <strong>{player.displayName}</strong>
                <span>{positionNames[player.slot]}</span>
                {player.userId === snapshot.team?.captain_id && <small>CAPTAIN</small>}
              </div>)}
            </div>
            <div className="game-team-actions">
              {isCaptain && <button className="messages-primary-button" type="button" disabled={busy}
                onClick={() => void submit({ action: 'create_match' })}>
                Challenge another team
              </button>}
              <button className="messages-secondary-button" type="button" disabled={busy}
                onClick={() => void submit({ action: 'leave_team' })}>
                Leave team
              </button>
            </div>
          </section> : <section className="panel game-team-panel">
            <div className="section-heading">
              <div>
                <div className="eyebrow"><span />FORM A TEAM</div>
                <h2>Join the game</h2>
                <p>Create a side or join one with an invite code from its captain.</p>
              </div>
              <Users size={22} aria-hidden="true" />
            </div>
            <div className="game-team-forms">
              <form className="game-form" onSubmit={createTeam}>
                <label htmlFor="game-team-name">Team name</label>
                <input id="game-team-name" value={teamName} onChange={(event) => setTeamName(event.target.value)}
                  minLength={3} maxLength={24} required placeholder="e.g. Red Hawks" />
                <button className="messages-primary-button" type="submit" disabled={busy}>
                  Create team
                </button>
              </form>
              <form className="game-form" onSubmit={joinTeam}>
                <label htmlFor="game-invite-code">Team invite code</label>
                <input id="game-invite-code" value={inviteCode} onChange={(event) => setInviteCode(event.target.value.toUpperCase())}
                  minLength={6} maxLength={16} required placeholder="Enter captain’s code" />
                <button className="messages-secondary-button" type="submit" disabled={busy}>
                  Join team
                </button>
              </form>
            </div>
          </section>}

          <section className="panel game-challenges-panel">
            <div className="section-heading">
              <div>
                <h2>Open challenges</h2>
                <p>Approved teams looking for an opponent.</p>
              </div>
              <Goal size={21} aria-hidden="true" />
            </div>
            {snapshot?.challenges.length ? snapshot.challenges.map((challenge) => <div className="game-challenge-row" key={challenge.id}>
              <div>
                <strong>{challenge.teamName}</strong>
                <span>{challenge.rosterCount}/5 players · Open match</span>
              </div>
              <button className="messages-primary-button" type="button" disabled={busy || !isCaptain}
                onClick={() => void submit({ action: 'accept_match', matchId: challenge.id })}>
                Accept challenge
              </button>
            </div>) : <p className="empty-row">No open challenges right now.</p>}
            {snapshot?.team && !isCaptain && snapshot.challenges.length > 0
              && <p className="game-note">Ask your captain to accept a challenge for your team.</p>}
          </section>

          {activeMatches.map((match) => <GameMatchBoard
            key={match.id}
            match={match}
            userId={snapshot?.member.user_id ?? ''}
            busy={busy}
            onMove={(move) => void submit({ action: 'play', matchId: match.id, move })}
          />)}

          {completedMatches.length > 0 && <section className="panel game-finished-panel">
            <div className="section-heading"><div><h2>Finished matches</h2><p>First team to three goals wins.</p></div></div>
            {completedMatches.map((match) => <div className="game-finished-row" key={match.id}>
              <strong>{match.teamAName}</strong><b>{match.scoreA}–{match.scoreB}</b>
              <strong>{match.teamBName ?? 'Opponent'}</strong><span>{match.lastEvent}</span>
            </div>)}
          </section>}

          {snapshot?.team && snapshot.matches.length === 0 && snapshot.challenges.length === 0
            && <section className="panel game-empty-panel">
              <Shield size={20} aria-hidden="true" />
              <p>Your team is ready. Share the invite code or post a challenge to find an opponent.</p>
            </section>}
        </>}
    </main>
  </div>
}

function GameMatchBoard({ match, userId, busy, onMove, onReset, preview = false }: {
  match: GameMatch
  userId: string
  busy: boolean
  onMove: (move: GameMove) => void
  onReset?: () => void
  preview?: boolean
}) {
  const state = match.state
  if (!state || !match.teamB) return null
  const myPlayer = state.players.find((player) => player.userId === userId)
  const isMyTurn = match.currentTurnUserId === userId
  const hasBall = state.ballCarrierId === userId
  const carrier = state.players.find((player) => player.userId === state.ballCarrierId)
  const attackingGoalY = myPlayer?.teamId === match.teamA ? 0 : fieldHeight - 1
  const shotDistance = myPlayer ? distance(myPlayer.x, myPlayer.y, Math.floor(fieldWidth / 2), attackingGoalY) : Infinity
  const canTackle = myPlayer && carrier && carrier.teamId !== myPlayer.teamId
    && distance(myPlayer.x, myPlayer.y, carrier.x, carrier.y) === 1
  const teamMates = state.players.filter((player) => player.teamId === myPlayer?.teamId && player.userId !== userId)
    .filter((player) => myPlayer && distance(myPlayer.x, myPlayer.y, player.x, player.y) <= 4)
  const players = state.players

  function moveTo(x: number, y: number) {
    if (!isMyTurn || !myPlayer || busy) return
    const adjacent = distance(myPlayer.x, myPlayer.y, x, y) === 1
    const occupied = players.some((player) => player.x === x && player.y === y)
    if (adjacent && !occupied) onMove({ type: 'move', x, y })
  }

  return <section className="panel game-match-panel">
    <div className="section-heading">
      <div>
        <div className="eyebrow"><span />{preview ? 'MATCH PREVIEW' : 'LIVE MATCH'} <b>·</b> TURN {match.turnIndex + 1}</div>
        <h2>{match.teamAName} <span className="game-score">{match.scoreA}–{match.scoreB}</span> {match.teamBName}</h2>
        <p>{match.lastEvent}</p>
      </div>
      {preview ? <span className="game-preview-controls">
        <button className="messages-secondary-button" type="button" onClick={onReset}>
          <RefreshCw size={14} /> Reset
        </button>
        <Eye size={18} className="game-preview-icon" aria-label="Sample match preview" />
      </span>
        : <RefreshCw size={18} className="game-live-indicator" aria-label="Match updates automatically" />}
    </div>

    {preview && <p className="game-preview-note">Solo sandbox: take turns for both teams. Actions stay in this preview and are never saved.</p>}

    <div className="game-match-layout">
      <div className="tactical-pitch" role="grid" aria-label="Tactical soccer pitch">
        <svg className="paper-soccer-markings" viewBox="0 0 7 13" preserveAspectRatio="none" aria-hidden="true">
          <path d="M.08 .08H6.92V12.92H.08Z M.08 6.5H6.92" />
          <circle cx="3.5" cy="6.5" r="1.05" />
          <circle cx="3.5" cy="6.5" r=".035" className="paper-soccer-spot" />
          <rect x="1.25" y=".08" width="4.5" height="1.5" />
          <rect x="2.15" y=".08" width="2.7" height=".65" />
          <path d="M2.45 1.58 A1.05 1.05 0 0 0 4.55 1.58" />
          <rect x="1.25" y="11.42" width="4.5" height="1.5" />
          <rect x="2.15" y="12.27" width="2.7" height=".65" />
          <path d="M2.45 11.42 A1.05 1.05 0 0 1 4.55 11.42" />
          <rect x="2.35" y=".08" width="2.3" height=".34" className="paper-soccer-goal-net" />
          <rect x="2.35" y="12.58" width="2.3" height=".34" className="paper-soccer-goal-net" />
        </svg>
        {Array.from({ length: fieldHeight }, (_, y) => Array.from({ length: fieldWidth }, (_, x) => {
          const player = state.players.find((entry) => entry.x === x && entry.y === y)
          const canMove = Boolean(isMyTurn && myPlayer && !busy
            && distance(myPlayer.x, myPlayer.y, x, y) === 1
            && !player)
          const carrierClass = player?.userId === state.ballCarrierId ? ' has-ball' : ''
          const selfClass = player?.userId === userId ? ' is-you' : ''
          return <button
            className={`game-pitch-cell${y === 6 ? ' game-pitch-midline' : ''}${canMove ? ' can-move' : ''}`}
            type="button"
            role="gridcell"
            key={`${x}-${y}`}
            disabled={!canMove}
            aria-label={player
              ? `${player.displayName}, ${player.teamId === match.teamA ? match.teamAName : match.teamBName}${player.userId === state.ballCarrierId ? ', has ball' : ''}`
              : `Pitch square ${x + 1}, ${y + 1}${canMove ? ', move here' : ''}`}
            onClick={() => moveTo(x, y)}
          >
            {player && <span className={`soccer-figurine${player.teamId === match.teamA ? ' home' : ' away'}${carrierClass}${selfClass}`}>
              <i className="soccer-figurine-shadow" />
              <i className="soccer-figurine-head" />
              <i className="soccer-figurine-body">{player.slot + 1}</i>
              <i className="soccer-figurine-legs" />
            </span>}
          </button>
        }))}
      </div>

      <aside className="game-turn-panel">
        <div className="game-turn-status">
          <span>{isMyTurn ? 'YOUR TURN' : 'WAITING FOR'}</span>
          <strong>{isMyTurn ? myPlayer?.displayName : match.currentTurnName ?? 'opponent'}</strong>
        </div>
        {isMyTurn ? <>
          <p className="game-instruction">{preview
            ? 'Play either side to try moves and tactical actions.'
            : 'Move one square on the pitch, or choose a tactical action.'}</p>
          {hasBall && <div className="game-action-group">
            <span>PASS TO</span>
            {teamMates.length ? teamMates.map((player) => <button key={player.userId} className="messages-secondary-button"
              type="button" disabled={busy} onClick={() => onMove({ type: 'pass', targetUserId: player.userId })}>
              {player.displayName}
            </button>) : <small>No teammate is close enough.</small>}
          </div>}
          {hasBall && shotDistance <= 4 && <button className="messages-primary-button" type="button" disabled={busy}
            onClick={() => onMove({ type: 'shoot' })}>Shoot on goal</button>}
          {canTackle && <button className="messages-secondary-button" type="button" disabled={busy}
            onClick={() => onMove({ type: 'tackle' })}>Tackle for the ball</button>}
          <button className="game-hold-button" type="button" disabled={busy}
            onClick={() => onMove({ type: 'hold' })}>Hold position · end turn</button>
        </> : <p className="game-instruction">The pitch updates automatically after each move.</p>}
        <div className="game-legend">
          <span><i className="game-legend-home" />{match.teamAName}</span>
          <span><i className="game-legend-away" />{match.teamBName}</span>
          <span><i className="game-legend-ball" />Ball carrier</span>
        </div>
      </aside>
    </div>
  </section>
}

export default Game

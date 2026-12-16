import { randomBytes } from 'node:crypto'
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js'
import type { Database, Json } from '../src/database.types.ts'

type GameMember = Pick<Database['public']['Tables']['beta_members']['Row'], 'user_id' | 'display_name' | 'role'>
type TeamRow = Database['public']['Tables']['game_teams']['Row']
type TeamMemberRow = Database['public']['Tables']['game_team_members']['Row']
type MatchRow = Database['public']['Tables']['game_matches']['Row']
type TeamRosterEntry = { userId: string; displayName: string; slot: number }
type GamePlayer = TeamRosterEntry & { teamId: string; x: number; y: number }
type GameState = { players: GamePlayer[]; ballCarrierId: string }

export type GameAccess = {
  adminClient: SupabaseClient<Database>
  user: User
  member: GameMember
}

export class GameError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function gameJson(status: number, body: Record<string, unknown>) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
}

function throwDatabaseError(error: { code?: string; message: string } | null, message: string): asserts error is null {
  if (error) {
    console.error(message, error.message)
    if (error.code === '42P01' || error.code === 'PGRST202' || error.code === 'PGRST205') {
      throw new GameError(503, 'Game tables are not set up yet. Run supabase/tactical-game.sql in the Supabase SQL Editor.')
    }
    throw new GameError(502, message)
  }
}

export async function authorizeGameMember(request: Request): Promise<GameAccess> {
  const supabaseUrl = process.env.VITE_SUPABASE_URL?.trim()
  const publishableKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim()
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim()
  if (!supabaseUrl || !publishableKey || !serviceRoleKey) {
    throw new GameError(503, 'The tactical game is not configured.')
  }

  const accessToken = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]
  if (!accessToken) throw new GameError(401, 'Sign in is required to play.')

  const authClient = createClient<Database>(supabaseUrl, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: { user }, error: authError } = await authClient.auth.getUser(accessToken)
  if (authError || !user) throw new GameError(401, 'Your sign-in has expired.')

  const adminClient = createClient<Database>(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { data: member, error } = await adminClient
    .from('beta_members')
    .select('user_id, display_name, role')
    .eq('user_id', user.id)
    .eq('active', true)
    .maybeSingle()
  throwDatabaseError(error, 'Could not verify game access.')
  if (!member) throw new GameError(403, 'Only approved team members can play.')

  return { adminClient, user, member }
}

async function getMembership(adminClient: SupabaseClient<Database>, userId: string) {
  const { data, error } = await adminClient
    .from('game_team_members')
    .select('*')
    .eq('user_id', userId)
    .maybeSingle()
  throwDatabaseError(error, 'Could not load team membership.')
  return data
}

async function getTeam(adminClient: SupabaseClient<Database>, teamId: string) {
  const { data, error } = await adminClient
    .from('game_teams')
    .select('*')
    .eq('id', teamId)
    .maybeSingle()
  throwDatabaseError(error, 'Could not load the game team.')
  return data
}

async function getRoster(adminClient: SupabaseClient<Database>, teamId: string): Promise<TeamRosterEntry[]> {
  const { data: members, error: membersError } = await adminClient
    .from('game_team_members')
    .select('*')
    .eq('team_id', teamId)
    .order('slot')
  throwDatabaseError(membersError, 'Could not load the team roster.')
  if (!members?.length) return []

  const userIds = members.map((member) => member.user_id)
  const { data: profiles, error: profilesError } = await adminClient
    .from('beta_members')
    .select('user_id, display_name')
    .in('user_id', userIds)
  throwDatabaseError(profilesError, 'Could not load player names.')
  const names = new Map((profiles ?? []).map((profile) => [profile.user_id, profile.display_name]))
  return members.map((member) => ({
    userId: member.user_id,
    displayName: names.get(member.user_id) ?? 'Team player',
    slot: member.slot,
  }))
}

function isGamePlayer(value: Json | undefined): value is Json & GamePlayer {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const player = value as Record<string, Json | undefined>
  return typeof player.userId === 'string'
    && typeof player.teamId === 'string'
    && typeof player.displayName === 'string'
    && typeof player.slot === 'number'
    && typeof player.x === 'number'
    && typeof player.y === 'number'
}

function readGameState(value: Json | null): GameState | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const state = value as Record<string, Json | undefined>
  if (typeof state.ballCarrierId !== 'string' || !Array.isArray(state.players)) return null
  if (!state.players.every(isGamePlayer)) return null
  return { players: state.players, ballCarrierId: state.ballCarrierId }
}

function createFormation(teamAId: string, rosterA: TeamRosterEntry[], teamBId: string, rosterB: TeamRosterEntry[]) {
  const positionsA = [[3, 12], [1, 9], [5, 9], [3, 7], [3, 4]]
  const positionsB = [[3, 0], [1, 3], [5, 3], [3, 5], [3, 8]]
  const players = [
    ...rosterA.map((member) => ({
      ...member,
      teamId: teamAId,
      x: positionsA[member.slot][0],
      y: positionsA[member.slot][1],
    })),
    ...rosterB.map((member) => ({
      ...member,
      teamId: teamBId,
      x: positionsB[member.slot][0],
      y: positionsB[member.slot][1],
    })),
  ]
  const kickoff = players.find((player) => player.teamId === teamAId && player.slot === 3)
    ?? players.find((player) => player.teamId === teamAId)
  if (!kickoff) throw new GameError(409, 'Both teams need at least one player to start.')
  return { players, ballCarrierId: kickoff.userId } satisfies GameState
}

function currentTurnPlayer(match: MatchRow, state: GameState) {
  if (!match.team_b) return null
  const sideA = match.turn_index % 2 === 0
  const teamId = sideA ? match.team_a : match.team_b
  const teamRoster = state.players
    .filter((player) => player.teamId === teamId)
    .sort((left, right) => left.slot - right.slot)
  if (!teamRoster.length) return null
  const round = Math.floor(match.turn_index / 2)
  return teamRoster[round % teamRoster.length]
}

function initialKickoff(state: GameState, teamId: string): GameState {
  const player = state.players.find((entry) => entry.teamId === teamId && entry.slot === 3)
    ?? state.players.find((entry) => entry.teamId === teamId)
  if (!player) return state
  return { ...createFormationFromPlayers(state.players), ballCarrierId: player.userId }
}

function createFormationFromPlayers(players: GamePlayer[]) {
  const positionsA = [[3, 12], [1, 9], [5, 9], [3, 7], [3, 4]]
  const positionsB = [[3, 0], [1, 3], [5, 3], [3, 5], [3, 8]]
  return {
    players: players.map((player) => {
      const positions = player.teamId === players[0]?.teamId ? positionsA : positionsB
      return { ...player, x: positions[player.slot][0], y: positions[player.slot][1] }
    }),
    ballCarrierId: players[0]?.userId ?? '',
  }
}

type GameAction =
  | { type: 'move'; x: number; y: number }
  | { type: 'pass'; targetUserId: string }
  | { type: 'tackle' }
  | { type: 'hold' }
  | { type: 'shoot' }

function resolveAction(match: MatchRow, state: GameState, action: GameAction, userId: string) {
  const actor = state.players.find((player) => player.userId === userId)
  if (!actor || !match.team_b) throw new GameError(409, 'This match roster is incomplete.')
  const playerIndex = state.players.findIndex((player) => player.userId === userId)

  if (action.type === 'hold') {
    return {
      state,
      scoreA: match.score_a,
      scoreB: match.score_b,
      status: match.status,
      event: `${actor.displayName} held position.`,
    }
  }

  if (action.type === 'move') {
    if (!Number.isInteger(action.x) || !Number.isInteger(action.y)
      || action.x < 0 || action.x > 6 || action.y < 0 || action.y > 12
      || Math.abs(actor.x - action.x) + Math.abs(actor.y - action.y) !== 1) {
      throw new GameError(400, 'Move one square in any direction.')
    }
    if (state.players.some((player) => player.x === action.x && player.y === action.y)) {
      throw new GameError(409, 'That square is occupied.')
    }
    const players = state.players.slice()
    players[playerIndex] = { ...actor, x: action.x, y: action.y }
    return { state: { ...state, players }, scoreA: match.score_a, scoreB: match.score_b, status: match.status, event: `${actor.displayName} moved.` }
  }

  if (action.type === 'pass') {
    if (state.ballCarrierId !== userId) throw new GameError(409, 'Only the player with the ball can pass.')
    const target = state.players.find((player) => player.userId === action.targetUserId)
    if (!target || target.teamId !== actor.teamId || target.userId === userId) {
      throw new GameError(400, 'Choose a teammate to receive the pass.')
    }
    if (Math.abs(actor.x - target.x) + Math.abs(actor.y - target.y) > 4) {
      throw new GameError(400, 'That teammate is too far away to pass to.')
    }
    return {
      state: { ...state, ballCarrierId: target.userId },
      scoreA: match.score_a,
      scoreB: match.score_b,
      status: match.status,
      event: `${actor.displayName} passed to ${target.displayName}.`,
    }
  }

  if (action.type === 'tackle') {
    const carrier = state.players.find((player) => player.userId === state.ballCarrierId)
    if (!carrier || carrier.teamId === actor.teamId
      || Math.abs(actor.x - carrier.x) + Math.abs(actor.y - carrier.y) !== 1) {
      throw new GameError(400, 'Move next to the opposing ball carrier to tackle.')
    }
    return {
      state: { ...state, ballCarrierId: actor.userId },
      scoreA: match.score_a,
      scoreB: match.score_b,
      status: match.status,
      event: `${actor.displayName} won the ball with a tackle.`,
    }
  }

  if (state.ballCarrierId !== userId) throw new GameError(409, 'Only the player with the ball can shoot.')
  const goalY = actor.teamId === match.team_a ? 0 : 12
  const distance = Math.abs(actor.x - 3) + Math.abs(actor.y - goalY)
  if (distance > 4) throw new GameError(400, 'Move closer to goal before shooting.')

  const scores = Math.random() < Math.max(0.2, 0.72 - distance * 0.12)
  if (scores) {
    const scoreA = match.score_a + (actor.teamId === match.team_a ? 1 : 0)
    const scoreB = match.score_b + (actor.teamId === match.team_b ? 1 : 0)
    const status = scoreA >= 3 || scoreB >= 3 ? 'finished' : match.status
    const concedeTeamId = actor.teamId === match.team_a ? match.team_b : match.team_a
    const resetState = initialKickoff(state, concedeTeamId)
    return {
      state: resetState,
      scoreA,
      scoreB,
      status,
      event: status === 'finished'
        ? `${actor.displayName} scored the winning goal.`
        : `${actor.displayName} scored! ${scoreA}–${scoreB}.`,
    }
  }

  const opponents = state.players.filter((player) => player.teamId !== actor.teamId)
  const nearestOpponent = opponents.sort((left, right) =>
    (Math.abs(left.x - actor.x) + Math.abs(left.y - actor.y))
    - (Math.abs(right.x - actor.x) + Math.abs(right.y - actor.y)),
  )[0]
  if (!nearestOpponent) throw new GameError(409, 'The opposing team has no players.')
  return {
    state: { ...state, ballCarrierId: nearestOpponent.userId },
    scoreA: match.score_a,
    scoreB: match.score_b,
    status: match.status,
    event: `${actor.displayName}'s shot was stopped by the defense.`,
  }
}

async function requireTeam(access: GameAccess) {
  const membership = await getMembership(access.adminClient, access.member.user_id)
  if (!membership) throw new GameError(409, 'Create or join a team first.')
  const team = await getTeam(access.adminClient, membership.team_id)
  if (!team) throw new GameError(404, 'That team no longer exists.')
  return { membership, team }
}

export async function createTeam(access: GameAccess, name: string) {
  if (await getMembership(access.adminClient, access.member.user_id)) {
    throw new GameError(409, 'Leave your current team before creating another.')
  }
  const code = randomBytes(6).toString('hex').toUpperCase()
  const { data: team, error } = await access.adminClient
    .from('game_teams')
    .insert({ name: name.trim(), invite_code: code, captain_id: access.member.user_id })
    .select('*')
    .single()
  throwDatabaseError(error, 'Could not create the team.')
  if (!team) throw new GameError(500, 'Could not create the team.')

  const { error: memberError } = await access.adminClient
    .from('game_team_members')
    .insert({ team_id: team.id, user_id: access.member.user_id, slot: 0 })
  if (memberError) {
    await access.adminClient.from('game_teams').delete().eq('id', team.id)
    if (memberError.code === '23505') throw new GameError(409, 'You have already joined a team.')
    throwDatabaseError(memberError, 'Could not join your new team.')
  }
  return { teamId: team.id }
}

export async function joinTeam(access: GameAccess, inviteCode: string) {
  if (await getMembership(access.adminClient, access.member.user_id)) {
    throw new GameError(409, 'Leave your current team before joining another.')
  }
  const { data: team, error } = await access.adminClient
    .from('game_teams')
    .select('*')
    .eq('invite_code', inviteCode.trim().toUpperCase())
    .maybeSingle()
  throwDatabaseError(error, 'Could not find that team.')
  if (!team) throw new GameError(404, 'No team has that invite code.')

  const { data: roster, error: rosterError } = await access.adminClient
    .from('game_team_members')
    .select('slot')
    .eq('team_id', team.id)
    .order('slot')
  throwDatabaseError(rosterError, 'Could not load the team roster.')
  const occupiedSlots = new Set((roster ?? []).map((entry) => entry.slot))
  const slot = [0, 1, 2, 3, 4].find((candidate) => !occupiedSlots.has(candidate))
  if (slot === undefined) throw new GameError(409, 'That team is full (five players maximum).')

  const { error: joinError } = await access.adminClient
    .from('game_team_members')
    .insert({ team_id: team.id, user_id: access.member.user_id, slot })
  if (joinError?.code === '23505') throw new GameError(409, 'The team filled up or you have already joined a team.')
  throwDatabaseError(joinError, 'Could not join that team.')
  return { teamId: team.id }
}

export async function leaveTeam(access: GameAccess) {
  const { team } = await requireTeam(access)
  const { data: matches, error } = await access.adminClient
    .from('game_matches')
    .select('state')
    .eq('status', 'active')
    .or(`team_a.eq.${team.id},team_b.eq.${team.id}`)
  throwDatabaseError(error, 'Could not check active matches.')
  if ((matches ?? []).some((match) => readGameState(match.state)?.players.some((player) => player.userId === access.member.user_id))) {
    throw new GameError(409, 'Finish your active match before leaving the team.')
  }

  const { error: deleteError } = await access.adminClient
    .from('game_team_members')
    .delete()
    .eq('team_id', team.id)
    .eq('user_id', access.member.user_id)
  throwDatabaseError(deleteError, 'Could not leave the team.')

  if (team.captain_id === access.member.user_id) {
    const { data: nextCaptain, error: nextCaptainError } = await access.adminClient
      .from('game_team_members')
      .select('user_id')
      .eq('team_id', team.id)
      .order('slot')
      .limit(1)
      .maybeSingle()
    throwDatabaseError(nextCaptainError, 'Could not transfer team captaincy.')
    if (nextCaptain) {
      const { error: captainError } = await access.adminClient
        .from('game_teams')
        .update({ captain_id: nextCaptain.user_id })
        .eq('id', team.id)
      throwDatabaseError(captainError, 'Could not transfer team captaincy.')
    } else {
      const { error: teamError } = await access.adminClient.from('game_teams').delete().eq('id', team.id)
      throwDatabaseError(teamError, 'Could not delete the empty team.')
    }
  }
  return { left: true }
}

export async function createMatch(access: GameAccess) {
  const { team } = await requireTeam(access)
  if (team.captain_id !== access.member.user_id) {
    throw new GameError(403, 'Only the team captain can post a match challenge.')
  }
  const { data, error } = await access.adminClient
    .from('game_matches')
    .insert({ team_a: team.id, status: 'open', last_event: `${team.name} is looking for an opponent.` })
    .select('id')
    .single()
  throwDatabaseError(error, 'Could not create a match challenge.')
  if (!data) throw new GameError(500, 'Could not create a match challenge.')
  return { matchId: data.id }
}

export async function acceptMatch(access: GameAccess, matchId: string) {
  const { team: joiningTeam } = await requireTeam(access)
  if (joiningTeam.captain_id !== access.member.user_id) {
    throw new GameError(403, 'Only the team captain can accept a match challenge.')
  }
  const { data: match, error } = await access.adminClient
    .from('game_matches')
    .select('*')
    .eq('id', matchId)
    .eq('status', 'open')
    .maybeSingle()
  throwDatabaseError(error, 'Could not load the match challenge.')
  if (!match) throw new GameError(404, 'That challenge is no longer available.')
  if (match.team_a === joiningTeam.id) throw new GameError(409, 'Your team cannot play itself.')

  const [teamA, rosterA, rosterB] = await Promise.all([
    getTeam(access.adminClient, match.team_a),
    getRoster(access.adminClient, match.team_a),
    getRoster(access.adminClient, joiningTeam.id),
  ])
  if (!teamA || !rosterA.length || !rosterB.length) throw new GameError(409, 'Both teams need at least one player.')
  const state = createFormation(match.team_a, rosterA, joiningTeam.id, rosterB)
  const { data: updated, error: updateError } = await access.adminClient
    .from('game_matches')
    .update({
      team_b: joiningTeam.id,
      status: 'active',
      turn_index: 0,
      state,
      last_event: `${teamA.name} vs ${joiningTeam.name} is underway.`,
      updated_at: new Date().toISOString(),
    })
    .eq('id', match.id)
    .eq('status', 'open')
    .is('team_b', null)
    .select('id')
    .maybeSingle()
  throwDatabaseError(updateError, 'Could not start the match.')
  if (!updated) throw new GameError(409, 'Another team has already accepted that challenge.')
  return { matchId: match.id }
}

export async function performGameAction(access: GameAccess, matchId: string, action: GameAction) {
  const { data: match, error } = await access.adminClient
    .from('game_matches')
    .select('*')
    .eq('id', matchId)
    .eq('status', 'active')
    .maybeSingle()
  throwDatabaseError(error, 'Could not load the active match.')
  if (!match) throw new GameError(404, 'That match is no longer active.')
  const state = readGameState(match.state)
  if (!state || !match.team_b) throw new GameError(409, 'The match state is unavailable.')

  const currentPlayer = currentTurnPlayer(match, state)
  if (!currentPlayer || currentPlayer.userId !== access.member.user_id) {
    throw new GameError(409, currentPlayer ? `It is ${currentPlayer.displayName}'s turn.` : 'The turn order is unavailable.')
  }
  const result = resolveAction(match, state, action, access.member.user_id)
  const { data: updated, error: updateError } = await access.adminClient
    .from('game_matches')
    .update({
      state: result.state,
      score_a: result.scoreA,
      score_b: result.scoreB,
      status: result.status,
      turn_index: match.turn_index + 1,
      last_event: result.event,
      updated_at: new Date().toISOString(),
    })
    .eq('id', match.id)
    .eq('status', 'active')
    .eq('turn_index', match.turn_index)
    .select('id')
    .maybeSingle()
  throwDatabaseError(updateError, 'Could not save your move.')
  if (!updated) throw new GameError(409, 'The match changed while you were acting. Refresh to see the latest turn.')
  return { matchId }
}

export async function getGameSnapshot(access: GameAccess) {
  const membership = await getMembership(access.adminClient, access.member.user_id)
  let team: (TeamRow & { roster: TeamRosterEntry[] }) | null = null
  if (membership) {
    const teamRow = await getTeam(access.adminClient, membership.team_id)
    if (teamRow) team = { ...teamRow, roster: await getRoster(access.adminClient, teamRow.id) }
  }

  const { data: openMatches, error: openError } = await access.adminClient
    .from('game_matches')
    .select('*')
    .eq('status', 'open')
    .order('created_at', { ascending: false })
    .limit(25)
  throwDatabaseError(openError, 'Could not load match challenges.')
  const challenges = (openMatches ?? []).filter((match) => match.team_a !== team?.id)
  const teamIds = new Set<string>()
  for (const match of challenges) teamIds.add(match.team_a)

  let matches: MatchRow[] = []
  if (team) {
    const { data, error } = await access.adminClient
      .from('game_matches')
      .select('*')
      .or(`team_a.eq.${team.id},team_b.eq.${team.id}`)
      .order('updated_at', { ascending: false })
      .limit(20)
    throwDatabaseError(error, 'Could not load your matches.')
    matches = data ?? []
    for (const match of matches) {
      teamIds.add(match.team_a)
      if (match.team_b) teamIds.add(match.team_b)
    }
  }

  const teamNames = new Map<string, string>()
  if (teamIds.size) {
    const { data, error } = await access.adminClient
      .from('game_teams')
      .select('id, name')
      .in('id', [...teamIds])
    throwDatabaseError(error, 'Could not load opposing team names.')
    for (const row of data ?? []) teamNames.set(row.id, row.name)
  }

  const challengeTeamIds = challenges.map((match) => match.team_a)
  const rosterCounts = new Map<string, number>()
  if (challengeTeamIds.length) {
    const { data, error } = await access.adminClient
      .from('game_team_members')
      .select('team_id')
      .in('team_id', challengeTeamIds)
    throwDatabaseError(error, 'Could not load challenge team sizes.')
    for (const row of data ?? []) rosterCounts.set(row.team_id, (rosterCounts.get(row.team_id) ?? 0) + 1)
  }

  return {
    member: access.member,
    team,
    challenges: challenges.map((match) => ({
      id: match.id,
      teamId: match.team_a,
      teamName: teamNames.get(match.team_a) ?? 'Team',
      rosterCount: rosterCounts.get(match.team_a) ?? 0,
      createdAt: match.created_at,
    })),
    matches: matches.map((match) => {
      const state = readGameState(match.state)
      const currentPlayer = state && match.status === 'active' ? currentTurnPlayer(match, state) : null
      return {
        id: match.id,
        teamA: match.team_a,
        teamB: match.team_b,
        teamAName: teamNames.get(match.team_a) ?? 'Team A',
        teamBName: match.team_b ? teamNames.get(match.team_b) ?? 'Team B' : null,
        status: match.status,
        turnIndex: match.turn_index,
        scoreA: match.score_a,
        scoreB: match.score_b,
        state,
        currentTurnUserId: currentPlayer?.userId ?? null,
        currentTurnName: currentPlayer?.displayName ?? null,
        lastEvent: match.last_event,
        updatedAt: match.updated_at,
      }
    }),
  }
}

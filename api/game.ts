import { z } from 'zod'
import {
  acceptMatch,
  authorizeGameMember,
  createMatch,
  createTeam,
  GameError,
  gameJson,
  getGameSnapshot,
  joinTeam,
  leaveTeam,
  performGameAction,
} from '../server/game.ts'

const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create_team'), name: z.string().trim().min(3).max(24) }),
  z.object({ action: z.literal('join_team'), inviteCode: z.string().trim().min(6).max(16) }),
  z.object({ action: z.literal('leave_team') }),
  z.object({ action: z.literal('create_match') }),
  z.object({ action: z.literal('accept_match'), matchId: z.string().uuid() }),
  z.object({
    action: z.literal('play'),
    matchId: z.string().uuid(),
    move: z.discriminatedUnion('type', [
      z.object({ type: z.literal('move'), x: z.number().int(), y: z.number().int() }),
      z.object({ type: z.literal('pass'), targetUserId: z.string().uuid() }),
      z.object({ type: z.literal('tackle') }),
      z.object({ type: z.literal('hold') }),
      z.object({ type: z.literal('shoot') }),
    ]),
  }),
])

function errorResponse(error: unknown) {
  if (error instanceof GameError) return gameJson(error.status, { error: error.message })
  console.error('Tactical game request failed:', error)
  return gameJson(500, { error: 'The tactical game request failed.' })
}

export async function GET(request: Request) {
  try {
    const access = await authorizeGameMember(request)
    return gameJson(200, await getGameSnapshot(access))
  } catch (error) {
    return errorResponse(error)
  }
}

export async function POST(request: Request) {
  try {
    const access = await authorizeGameMember(request)
    let body: unknown
    try {
      body = await request.json()
    } catch {
      return gameJson(400, { error: 'The request body must be valid JSON.' })
    }

    const parsed = requestSchema.safeParse(body)
    if (!parsed.success) return gameJson(400, { error: 'That game action is invalid.' })

    switch (parsed.data.action) {
      case 'create_team':
        return gameJson(200, await createTeam(access, parsed.data.name))
      case 'join_team':
        return gameJson(200, await joinTeam(access, parsed.data.inviteCode))
      case 'leave_team':
        return gameJson(200, await leaveTeam(access))
      case 'create_match':
        return gameJson(200, await createMatch(access))
      case 'accept_match':
        return gameJson(200, await acceptMatch(access, parsed.data.matchId))
      case 'play':
        return gameJson(200, await performGameAction(access, parsed.data.matchId, parsed.data.move))
    }
  } catch (error) {
    return errorResponse(error)
  }
}

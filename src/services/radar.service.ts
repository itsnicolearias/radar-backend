import { normalizeInterests } from "../utils/interests"
import { QueryTypes } from "sequelize"
import { sequelize } from "../models"
import { geoQuerySchema } from "../schemas/geo.schema"
import { validationError } from "../utils/errors"
import EventService from "./event.service"
import { serializeActivity } from "./agenda"
import { assertSearchRadius } from "./subscription-radius.service"
import { activePresence, presenceParams } from "./radar-presence.service"
import type { IUserPublicContext } from "../interfaces/user.interface"
import type { ISignalResponse } from "../interfaces/signal.interface"

type Contact = IUserPublicContext & {
  meters: number
  azimuth: number | null
  signal: ISignalResponse | null
  expiresAt: Date
}
const sectors = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"]
export function proximity(meters: number, azimuth: number | null) {
  const step = meters < 250 ? 50 : meters < 1000 ? 250 : 1000
  const min = Math.floor(meters / step) * step
  const sector = min === 0 || azimuth === null ? null : sectors[Math.round((azimuth * 4) / Math.PI) % 8]
  return { distanceBand: { min, max: min + step }, sector }
}

async function nearbyContacts(userId: string, sessionId: string | undefined, radius: number) {
  return sequelize.query<Contact>(
    `${activePresence}
    SELECT u.user_id AS "userId",u.username,u.display_name AS "displayName",
      ST_Distance(o.position,l.position) AS meters, ST_Azimuth(o.position,l.position) AS azimuth,
      least(o.renewed_at,l.renewed_at)+make_interval(secs=>$ttl) AS "expiresAt",
      json_build_object('photoUrl',p.photo_url,'bio',p.bio,'age',CASE WHEN p.show_age THEN p.age END,
        'interests',p.interests,'province',CASE WHEN p.show_location THEN p.province END,
        'showAge',p.show_age,'showLocation',p.show_location) AS "Profile",
      CASE WHEN s.signal_id IS NOT NULL THEN json_build_object('signalId',s.signal_id,
        'senderId',s.sender_id,'note',s.note,'createdAt',s.created_at) END AS signal
    FROM observer o JOIN live l ON l.user_id<>o.user_id AND ST_DWithin(o.position,l.position,$radius)
    JOIN users u ON u.user_id=l.user_id LEFT JOIN profiles p ON p.user_id=l.user_id
    LEFT JOIN LATERAL (SELECT * FROM signals WHERE sender_id=l.user_id AND created_at>now()-interval '24 hours'
      ORDER BY created_at DESC,signal_id LIMIT 1) s ON true ORDER BY meters,u.user_id`,
    { type: QueryTypes.SELECT, bind: { ...presenceParams(userId, sessionId), radius } }
  )
}

export const getNearbyAll = async (userId: string, query: unknown, sessionId?: string) => {
  const parsed = geoQuerySchema.safeParse(query)
  if (!parsed.success) throw validationError("Invalid radar coordinates or radius")
  const geo = parsed.data
  await assertSearchRadius(geo.radius, userId)
  const [contacts, activities] = await Promise.all([
    nearbyContacts(userId, sessionId, geo.radius),
    EventService.getNearbyEvents(geo, userId),
  ])
  const ordered = [
    ...contacts.map((row) => ({ id: row.userId, meters: row.meters })),
    ...activities.map((row) => ({ id: row.eventId, meters: Number(row.get("distance")) })),
  ].sort((a, b) => a.meters - b.meters || a.id.localeCompare(b.id))
  const rank = new Map(ordered.map(({ id }, index) => [id, index + 1]))
  const users = contacts.map(({ meters, azimuth, userId, username, displayName, Profile, expiresAt }) => ({
    userId,
    username,
    displayName,
    Profile: Profile?.interests ? { ...Profile, interests: normalizeInterests(Profile.interests) } : Profile,
    expiresAt,
    ...proximity(meters, azimuth),
    rank: rank.get(userId),
  }))
  const signals = contacts.flatMap(({ signal }, i) => {
    if (!signal) return []
    const { userId, displayName, Profile, distanceBand, sector, rank, expiresAt } = users[i]
    const signalExpiry = new Date(new Date(signal.createdAt).getTime() + 86400000)
    return [
      {
        ...signal,
        distanceBand,
        sector,
        rank,
        expiresAt: signalExpiry < expiresAt ? signalExpiry : expiresAt,
        Sender: { userId, displayName, Profile: { photoUrl: Profile?.photoUrl } },
      },
    ]
  })
  const events = activities.map((event) => ({ ...serializeActivity(event, userId), rank: rank.get(event.eventId) }))
  return { users, events, signals, total: ordered.length }
}

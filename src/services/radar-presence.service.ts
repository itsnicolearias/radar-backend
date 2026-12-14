import { QueryTypes, type Transaction } from "sequelize"
import { config } from "../config/config"
import { invalidateRadar } from "../config/realtime"
import { sequelize, type User } from "../models"
import { forbidden, unauthorized } from "../utils/errors"
import type { UpdateLocationInput } from "../schemas/user.schema"

export function radarVerificationFilter() {
  return config.radarAllowUnverifiedUsers ? {} : { isVerified: true }
}

export function canParticipateInRadar(user: User) {
  return user.isVerified || config.radarAllowUnverifiedUsers
}

export function radarPresence(user: User) {
  return { visible: canParticipateInRadar(user) && user.isVisible === true && user.invisibleMode === false }
}

export function publishRadarPresence(previous: { visible: boolean }, current: { visible: boolean }) {
  if (previous.visible !== current.visible) invalidateRadar()
}

export function presenceParams(userId: string, sessionId = "legacy") {
  return { userId, sessionId, allowPending: config.radarAllowUnverifiedUsers, ttl: config.presenceTtlSeconds }
}

// The observer must have granted presence to this session. For other people
// select their newest live device. Neither chat activity nor users.last_* counts.
export const activePresence = `WITH live AS (
  SELECT DISTINCT ON (r.user_id) r.user_id, r.renewed_at,
    ST_MakePoint(r.longitude,r.latitude)::geography AS position
  FROM radar_presence r JOIN users u USING(user_id)
  WHERE r.renewed_at>statement_timestamp()-make_interval(secs=>$ttl)
    AND (r.user_id<>$userId OR r.session_id=$sessionId)
    AND u.account_type='personal' AND u.is_visible AND NOT u.invisible_mode
    AND ($allowPending OR u.is_verified)
  ORDER BY r.user_id,r.renewed_at DESC,r.session_id,r.channel
), observer AS (SELECT * FROM live WHERE user_id=$userId)`

export async function renewPresence(
  user: User,
  data: UpdateLocationInput,
  transaction: Transaction,
  sessionId = "legacy",
  channel = "http",
  version = 0
) {
  if (user.sessionVersion !== version) throw unauthorized()
  if (!radarPresence(user).visible) throw forbidden("Radar visibility required")
  await sequelize.query(
    `INSERT INTO radar_presence(user_id,session_id,channel,latitude,longitude)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id,session_id,channel) DO UPDATE
    SET renewed_at=clock_timestamp(),latitude=excluded.latitude,longitude=excluded.longitude`,
    { bind: [user.userId, sessionId, channel, data.latitude, data.longitude], transaction }
  )
  transaction.afterCommit(invalidateRadar)
  return {
    userId: user.userId,
    ...data,
    renewAfterSeconds: config.presenceRenewSeconds,
    ttlSeconds: config.presenceTtlSeconds,
  }
}

export async function revokePresence(userId: string, sessionId?: string, channel?: string, transaction?: Transaction) {
  const removed = await sequelize.query(
    `DELETE FROM radar_presence WHERE user_id=$1
    AND ($2::text IS NULL OR session_id=$2) AND ($3::text IS NULL OR channel=$3) RETURNING user_id`,
    { bind: [userId, sessionId ?? null, channel ?? null], type: QueryTypes.SELECT, transaction }
  )
  if (removed.length) {
    if (transaction) transaction.afterCommit(invalidateRadar)
    else invalidateRadar()
  }
}

export async function expirePresence() {
  const expired = await sequelize.query(
    "DELETE FROM radar_presence WHERE renewed_at<=now()-make_interval(secs=>$1) RETURNING user_id",
    { bind: [config.presenceTtlSeconds], type: QueryTypes.SELECT }
  )
  if (expired.length) invalidateRadar()
  await sequelize.query("DELETE FROM password_resets WHERE expires_at<=now()")
}

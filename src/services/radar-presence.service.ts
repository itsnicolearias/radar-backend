import { config } from "../config/config"
import { invalidateRadar } from "../config/realtime"
import type { User } from "../models"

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

export function discoveryParams(userId: string) {
  return { userId, allowPending: config.radarAllowUnverifiedUsers }
}

// Only an account's stored position can be its origin. Event searches have a separate origin.
export const radarAccounts = `WITH visible AS (
  SELECT user_id, ST_MakePoint(last_longitude,last_latitude)::geography AS position
  FROM users
  WHERE account_type='personal' AND is_visible AND NOT invisible_mode
    AND ($allowPending OR is_verified) AND display_name ~ '[^[:space:]]'
    AND last_latitude BETWEEN -90 AND 90 AND last_longitude BETWEEN -180 AND 180
), observer AS (SELECT * FROM visible WHERE user_id=$userId)`

export const radarNeighbors = `${radarAccounts}, neighbors AS (
  SELECT v.user_id, v.position, o.position AS origin
  FROM observer o JOIN visible v ON v.user_id<>o.user_id AND ST_DWithin(o.position,v.position,$radius)
  WHERE NOT EXISTS (SELECT 1 FROM connections c WHERE c.status='blocked' AND
    ((c.sender_id=o.user_id AND c.receiver_id=v.user_id) OR (c.sender_id=v.user_id AND c.receiver_id=o.user_id)))
)`

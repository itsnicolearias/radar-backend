import { QueryTypes } from "sequelize";
import { config } from "../config/config";
import { sequelize } from "../models";
import type User from "../models/user.model";
import type { GeoQueryInput } from "../schemas/geo.schema";
import { decimalToNumber } from "../utils/decimal";
import logger from "../utils/logger";

type Coordinates = Pick<GeoQueryInput, "latitude" | "longitude">;
type Presence = { userId: string; visible: boolean; coordinates: Coordinates | null };
type RadarEvent =
  | { userId: string; isVisible: boolean }
  | { userId: string; timestamp: Date };
type Watch = {
  userId: string;
  position: GeoQueryInput;
  send: (_event: string, _data: RadarEvent) => void;
};

const watches = new Map<string, Watch>();
const presenceUpdates = new Map<string, Promise<void>>();

export function radarVerificationFilter() {
  return config.radarAllowUnverifiedUsers ? {} : { isVerified: true };
}

export function canParticipateInRadar(user: User) {
  return user.isVerified || config.radarAllowUnverifiedUsers;
}

export function radarPresence(user: User): Presence {
  const latitude = decimalToNumber(user.lastLatitude);
  const longitude = decimalToNumber(user.lastLongitude);
  const hasLocation = latitude != null && Math.abs(latitude) <= 90
    && longitude != null && Math.abs(longitude) <= 180;
  return {
    userId: user.userId,
    visible: canParticipateInRadar(user) && user.isVisible === true && user.invisibleMode === false,
    coordinates: hasLocation ? { latitude, longitude } : null,
  };
}

// Only for the authenticated account. Email policy is independent of verification status.
export function ownRadarState(user: User) {
  return {
    isVisible: radarPresence(user).visible,
    invisibleMode: user.invisibleMode,
    emailVerificationRequired: !config.radarAllowUnverifiedUsers,
  };
}

export function watchRadar(socketId: string, watch: Watch) {
  watches.set(socketId, watch);
}

export function unwatchRadar(socketId: string) {
  watches.delete(socketId);
}

async function notifyObservers(previous: Presence, current: Presence) {
  const visibilityChanged = previous.visible !== current.visible;
  const before = previous.visible ? previous.coordinates : null;
  const after = current.visible ? current.coordinates : null;
  if (!before && !after) return;
  if (!visibilityChanged && before?.latitude === after?.latitude && before?.longitude === after?.longitude) return;

  const observers = [...watches].filter(([, watch]) => watch.userId !== current.userId);
  if (!observers.length) return;
  const snapshot = new Map(observers);

  const matches = await sequelize.query<{
    socket_id: string;
    was_nearby: boolean | null;
    is_nearby: boolean | null;
  }>(`
    SELECT socket_id,
      ST_DWithin(origin, ST_MakePoint(:previousLongitude, :previousLatitude)::geography, radius) AS was_nearby,
      ST_DWithin(origin, ST_MakePoint(:longitude, :latitude)::geography, radius) AS is_nearby
    FROM (
      SELECT socket_id, radius, ST_MakePoint(longitude, latitude)::geography AS origin
      FROM jsonb_to_recordset(CAST(:observers AS jsonb))
        AS observers(socket_id TEXT, longitude DOUBLE PRECISION, latitude DOUBLE PRECISION, radius DOUBLE PRECISION)
    ) AS searches
  `, {
    type: QueryTypes.SELECT,
    replacements: {
      observers: JSON.stringify(observers.map(([socketId, watch]) => ({ socket_id: socketId, ...watch.position }))),
      previousLatitude: before?.latitude ?? null,
      previousLongitude: before?.longitude ?? null,
      latitude: after?.latitude ?? null,
      longitude: after?.longitude ?? null,
    },
  });

  for (const { socket_id: socketId, was_nearby: wasNearby, is_nearby: isNearby } of matches) {
    const observer = snapshot.get(socketId);
    if (!observer || watches.get(socketId) !== observer) continue;

    if ((visibilityChanged || !isNearby) && (wasNearby || isNearby)) {
      observer.send("radar:visibility-changed", { userId: current.userId, isVisible: Boolean(isNearby) });
    } else if (after && isNearby) {
      observer.send("location-updated", { userId: current.userId, timestamp: new Date() });
    }
  }
}

export function publishRadarPresence(previous: Presence, current: Presence) {
  // Serialize notifications for a given user so a slower query cannot publish out of order.
  const pending = (presenceUpdates.get(current.userId) ?? Promise.resolve())
    .then(() => notifyObservers(previous, current))
    .catch(() => logger.error("Error publishing radar presence"));
  presenceUpdates.set(current.userId, pending);
  void pending.then(() => {
    if (presenceUpdates.get(current.userId) === pending) presenceUpdates.delete(current.userId);
  });
  return pending;
}

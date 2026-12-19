import { Op } from "sequelize";
import { User, sequelize } from "../models";
import type { IRadarUserResponse } from "../interfaces/radar.interface";
import { geoQuerySchema, type GeoQueryInput } from "../schemas/geo.schema";
import { publicProximity, queryPoint, radarPoints } from "./radar-proximity";
import { validationError } from "../utils/errors";
import EventService from "./event.service";
import SignalService from "./signal.service";
import { assertSearchRadius } from "./subscription-radius.service";
import { radarVerificationFilter } from "./radar-presence.service";
import { contextUserAttributes, publicProfileInclude, publicUserContext } from "./user-directory.service";

export const getNearbyUsers = async (
  userId: string,
  { latitude, longitude, radius }: GeoQueryInput
): Promise<IRadarUserResponse[]> => {
  const origin = sequelize.literal(queryPoint(longitude, latitude));
  const position = sequelize.literal(radarPoints.user);
  const nearbyUsers = await User.findAll({
    where: {
      userId: { [Op.ne]: userId },
      accountType: "personal",
      ...radarVerificationFilter(),
      isVisible: true,
      invisibleMode: false,
      lastLatitude: { [Op.between]: [-90, 90] },
      lastLongitude: { [Op.between]: [-180, 180] },
      [Op.and]: sequelize.where(sequelize.fn("ST_DWithin", origin, position, radius), true),
    },
    include: [publicProfileInclude()],
    attributes: [
      ...contextUserAttributes,
      [sequelize.fn("ST_Distance", origin, position), "meters"],
      [sequelize.fn("ST_Azimuth", origin, position), "azimuth"],
    ],
    order: [[sequelize.col("meters"), "ASC"], ["userId", "ASC"]],
    limit: 50,
  });

  return nearbyUsers.map((user) => ({
    ...publicUserContext(user),
    ...publicProximity(user.get("meters"), user.get("azimuth"), user.Profile?.showLocation === true),
  }));
};

export const getNearbyAll = async (userId: string, query: unknown) => {
  const parsed = geoQuerySchema.safeParse(query);
  if (!parsed.success) {
    throw validationError(parsed.error.issues.map(({ path, message }) =>
      `${path.join(".")}: ${message}`
    ).join(", "));
  }
  const geo = parsed.data;
  await assertSearchRadius(geo.radius, userId);

  const [users, events, signals] = await Promise.all([
    getNearbyUsers(userId, geo),
    EventService.getNearbyEvents(geo, userId),
    SignalService.getNearbySignals(userId, geo),
  ]);

  return { users, events, signals };
};

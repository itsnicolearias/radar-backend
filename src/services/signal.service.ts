import Signal from '../models/signal.model';
import User from '../models/user.model';
import { Profile, sequelize } from '../models';
import { QueryTypes } from 'sequelize';
import { config } from '../config/config';
import boom, { badRequest } from '@hapi/boom';
import type { ISignalResponse } from '../interfaces/signal.interface';
import type { GeoQueryInput } from '../schemas/geo.schema';
import type { OpenSignalInput } from '../schemas/signal.schema';
import { getMaxSearchRadius } from './subscription-radius.service';
import { radarPresence } from './radar-presence.service';
import type { IRadarSignalResponse } from '../interfaces/radar.interface';
import { publicDistance } from './radar-proximity';

const SIGNAL_LIFETIME = 24 * 60 * 60 * 1000;

function forViewer<T extends Pick<ISignalResponse, "senderId" | "viewCount">>(signal: T, viewerId: string) {
  if (signal.senderId === viewerId) return signal;
  const visible = { ...signal };
  delete visible.viewCount;
  return visible;
}

class SignalService {
  async getNearbySignals(viewerId: string, { latitude, longitude, radius }: GeoQueryInput): Promise<IRadarSignalResponse[]> {
    try {
      const twentyFourHoursAgo = new Date(Date.now() - SIGNAL_LIFETIME).toISOString();

      const sql = `
        SELECT
          s.signal_id AS "signalId",
          s.sender_id AS "senderId",
          s.note AS "note",
          s.view_count AS "viewCount",
          s.created_at AS "createdAt",
          ST_Distance(
            ST_MakePoint(:lng, :lat)::geography,
            ST_MakePoint(u.last_longitude, u.last_latitude)::geography
          ) AS "distance",
          u.user_id AS "Sender.userId",
          u.display_name AS "Sender.displayName",
          p.photo_url AS "Sender.Profile.photoUrl"
        FROM signals s
        JOIN users u ON u.user_id = s.sender_id
        JOIN profiles p ON p.user_id = u.user_id
        JOIN (
          SELECT sender_id, MAX(created_at) AS max_created_at
          FROM signals
          WHERE created_at >= :since
          GROUP BY sender_id
        ) latest ON latest.sender_id = s.sender_id AND latest.max_created_at = s.created_at
        WHERE u.account_type = 'personal'
          AND (:allowUnverified OR u.is_verified IS TRUE)
          AND u.is_visible IS TRUE AND u.invisible_mode IS FALSE
          AND u.last_latitude BETWEEN -90 AND 90 AND u.last_longitude BETWEEN -180 AND 180
          AND ST_DWithin(
            ST_MakePoint(:lng, :lat)::geography,
            ST_MakePoint(u.last_longitude, u.last_latitude)::geography,
            :radius
          )
        ORDER BY s.created_at DESC
        LIMIT 50`;

      const signals = await sequelize.query<IRadarSignalResponse>(sql, {
        replacements: {
          lng: longitude,
          lat: latitude,
          radius,
          since: twentyFourHoursAgo,
          allowUnverified: config.radarAllowUnverifiedUsers,
        },
        type: QueryTypes.SELECT,
        nest: true,
      });

      return signals.map(signal => ({
        ...forViewer(signal, viewerId),
        distance: publicDistance(signal.distance),
      }));
    } catch (error) {
      throw badRequest(error);
    }
  }

  async createSignal(senderId: string, note?: string) {
    try {
      const user = await User.scope("personal").findByPk(senderId);
      if (!user) {
        throw boom.notFound('User not found');
      }

      if (!radarPresence(user).visible) {
        throw boom.forbidden('You must be visible to send signals');
      }

      const signal = await Signal.create({
        senderId,
        note,
      });

      return signal;
    } catch (error) {
      throw badRequest(error);
    }
  }

  async getSignalById(signalId: string, viewerId: string) {
    const signal = await Signal.findByPk(signalId, {
      include: [
        {
          model: User,
          as: 'Sender',
          where: { accountType: 'personal' },
          attributes: ['userId', 'displayName', 'username'],
          include: [{ model: Profile, as: 'Profile', attributes: ['photoUrl'] }],
        },
      ],
    });

    if (!signal) {
      throw boom.notFound('Signal not found');
    }

    return forViewer(signal.toJSON<ISignalResponse>(), viewerId);
  }

  async registerSignalView(signalId: string, viewerId: string, { openingId, position }: OpenSignalInput) {
    return sequelize.transaction(async (transaction) => {
      const signal = await Signal.findByPk(signalId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!signal) throw boom.notFound('Signal not found');

      if (signal.senderId === viewerId) return;
      if (Date.now() - signal.createdAt.getTime() >= SIGNAL_LIFETIME) throw boom.notFound('Signal not found');

      const viewer = await User.scope('personal').findByPk(viewerId, { transaction });
      if (!viewer || !radarPresence(viewer).visible) throw boom.forbidden('Radar is unavailable');
      const maxRadius = await getMaxSearchRadius(viewerId, transaction);
      const coordinates = position ?? radarPresence(viewer).coordinates;
      const latitude = coordinates?.latitude;
      const longitude = coordinates?.longitude;
      const radius = position?.radius ?? maxRadius;
      if (latitude == null || longitude == null || radius > maxRadius) {
        throw boom.forbidden('Signal is outside your available radar');
      }

      const [sender] = await sequelize.query<{ user_id: string }>(`
        SELECT user_id FROM users
        WHERE user_id = :senderId AND account_type = 'personal'
          AND (:allowUnverified OR is_verified IS TRUE)
          AND is_visible IS TRUE AND invisible_mode IS FALSE
          AND last_latitude BETWEEN -90 AND 90 AND last_longitude BETWEEN -180 AND 180
          AND ST_DWithin(ST_MakePoint(last_longitude, last_latitude)::geography,
                         ST_MakePoint(:longitude, :latitude)::geography, :radius)
        FOR SHARE
      `, {
        type: QueryTypes.SELECT,
        transaction,
        replacements: { senderId: signal.senderId, allowUnverified: config.radarAllowUnverifiedUsers, latitude, longitude, radius },
      });
      if (!sender) throw boom.notFound('Signal not found');

      const [opening] = await sequelize.query<{ opening_id: string }>(`
        INSERT INTO signal_openings (signal_id, viewer_id, opening_id)
        VALUES (:signalId, :viewerId, :openingId)
        ON CONFLICT (signal_id, viewer_id, opening_id) DO NOTHING
        RETURNING opening_id
      `, {
        type: QueryTypes.SELECT,
        transaction,
        replacements: { signalId, viewerId, openingId },
      });

      if (!opening) return;

      const viewCount = signal.viewCount + 1;
      await signal.update({ viewCount }, { transaction });
    });
  }

}

export default new SignalService();

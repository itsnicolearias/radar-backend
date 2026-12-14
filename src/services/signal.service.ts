import { QueryTypes, type Transaction } from "sequelize"
import boom from "@hapi/boom"
import { Signal, User, Profile, sequelize } from "../models"
import { activePresence, presenceParams } from "./radar-presence.service"
import { getMaxSearchRadius } from "./subscription-radius.service"
import { invalidateRadar } from "../config/realtime"
import type { OpenSignalInput } from "../schemas/signal.schema"

export async function eligibleSignal(
  signalId: string,
  userId: string,
  sessionId?: string,
  transaction?: Transaction,
  radius?: number
) {
  const maximum = await getMaxSearchRadius(userId, transaction)
  if (radius !== undefined && radius > maximum) throw boom.forbidden()
  const [signal] = await sequelize.query<{ senderId: string }>(
    `${activePresence}
    SELECT s.sender_id AS "senderId" FROM observer o
    JOIN live l ON l.user_id<>o.user_id AND ST_DWithin(o.position,l.position,$radius)
    JOIN signals s ON s.sender_id=l.user_id
    WHERE s.signal_id=$signalId
      AND NOT EXISTS(SELECT 1 FROM connections c WHERE c.status='blocked' AND
        ((c.sender_id=o.user_id AND c.receiver_id=l.user_id) OR (c.sender_id=l.user_id AND c.receiver_id=o.user_id)))
      AND s.created_at>statement_timestamp()-interval '24 hours'`,
    {
      bind: { ...presenceParams(userId, sessionId), signalId, radius: radius ?? maximum },
      transaction,
      type: QueryTypes.SELECT,
    }
  )
  if (!signal) throw boom.notFound("Signal not found")
  return signal.senderId
}

class SignalService {
  async createSignal(senderId: string, note?: string, sessionId?: string) {
    if (!(await User.scope("personal").findByPk(senderId, { attributes: ["userId"] })))
      throw boom.notFound("User not found")
    const [live] = await sequelize.query(`${activePresence} SELECT user_id FROM observer`, {
      bind: presenceParams(senderId, sessionId),
      type: QueryTypes.SELECT,
    })
    if (!live) throw boom.forbidden("Live radar presence required")
    const signal = await Signal.create({ senderId, note })
    invalidateRadar()
    return signal
  }

  async getSignalById(signalId: string, viewerId: string, sessionId?: string) {
    const signal = await Signal.findByPk(signalId, {
      include: [
        {
          model: User,
          as: "Sender",
          where: { accountType: "personal" },
          attributes: ["userId", "displayName", "username"],
          include: [{ model: Profile, as: "Profile", attributes: ["photoUrl"] }],
        },
      ],
    })
    if (!signal) throw boom.notFound("Signal not found")
    if (signal.senderId === viewerId) return signal
    await eligibleSignal(signalId, viewerId, sessionId)
    const data = signal.toJSON()
    delete data.viewCount
    return data
  }

  async registerSignalView(
    signalId: string,
    viewerId: string,
    { openingId, position }: OpenSignalInput,
    sessionId?: string
  ) {
    return sequelize.transaction(async (transaction) => {
      const signal = await Signal.findByPk(signalId, { transaction, lock: transaction.LOCK.UPDATE })
      if (!signal) throw boom.notFound("Signal not found")
      if (signal.senderId === viewerId) return
      await eligibleSignal(signalId, viewerId, sessionId, transaction, position?.radius)
      const [opening] = await sequelize.query(
        `INSERT INTO signal_openings(signal_id,viewer_id,opening_id)
        VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING opening_id`,
        { type: QueryTypes.SELECT, transaction, bind: [signalId, viewerId, openingId] }
      )
      if (opening) await signal.increment("viewCount", { transaction })
    })
  }
}

export default new SignalService()

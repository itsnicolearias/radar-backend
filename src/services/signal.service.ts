import { Op, QueryTypes, type Transaction } from "sequelize"
import boom from "@hapi/boom"
import { Signal, User, Profile, sequelize, Subscription, SubscriptionPlan } from "../models"
import { discoveryParams, radarAccounts, radarNeighbors } from "./radar-presence.service"
import { getMaxSearchRadius } from "./subscription-radius.service"
import { invalidateRadar } from "../config/realtime"
import type { OpenSignalInput } from "../schemas/signal.schema"

const signalLifetime = 24 * 60 * 60 * 1000

export function signalExpiry(createdAt: Date | string) {
  return new Date(new Date(createdAt).getTime() + signalLifetime)
}

const activeSince = () => ({ [Op.gt]: sequelize.literal("statement_timestamp() - interval '24 hours'") })

export async function eligibleSignal(signalId: string, userId: string, transaction?: Transaction, radius?: number) {
  const maximum = await getMaxSearchRadius(userId, transaction)
  if (radius !== undefined && radius > maximum) throw boom.forbidden()
  const [signal] = await sequelize.query<{ senderId: string }>(
    `${radarNeighbors}
    SELECT s.sender_id AS "senderId" FROM neighbors n
    JOIN signals s ON s.sender_id=n.user_id
    WHERE s.signal_id=$signalId
      AND s.created_at>statement_timestamp()-interval '24 hours'`,
    {
      bind: { ...discoveryParams(userId), signalId, radius: radius ?? maximum },
      transaction,
      type: QueryTypes.SELECT,
    }
  )
  if (!signal) throw boom.notFound("Signal not found")
  return signal.senderId
}

function serializeSignal(signal: Signal, author: boolean) {
  const data = signal.toJSON()
  if (!author) delete data.viewCount
  return { ...data, expiresAt: signalExpiry(signal.createdAt) }
}

class SignalService {
  async createSignal(senderId: string, note?: string) {
    return sequelize.transaction(async (transaction) => {
      // Serialize the quota check and insert with changes to this account's visibility.
      const user = await User.scope("personal").findByPk(senderId, {
        attributes: ["userId"],
        transaction,
        lock: transaction.LOCK.NO_KEY_UPDATE,
      })
      if (!user) throw boom.notFound("User not found")
      const [observer] = await sequelize.query(`${radarAccounts} SELECT user_id FROM observer`, {
        bind: discoveryParams(senderId),
        type: QueryTypes.SELECT,
        transaction,
      })
      if (!observer) throw boom.forbidden("Radar visibility and location required")
      const now = new Date()
      const subscription = await Subscription.findOne({
        where: { userId: senderId, status: "active", startDate: { [Op.lte]: now }, endDate: { [Op.gt]: now } },
        include: [{ model: SubscriptionPlan, as: "Plan", attributes: ["name"], where: { isActive: true } }],
        order: [
          ["startDate", "DESC"],
          ["subscriptionId", "ASC"],
        ],
        transaction,
      })
      if (!subscription) throw boom.forbidden("No active subscription found")
      if (
        subscription.Plan.name === "Free" &&
        (await Signal.count({
          where: { senderId, createdAt: activeSince() },
          transaction,
        }))
      )
        throw boom.tooManyRequests("Free plan users can only send 1 signal every 24 hours")
      const signal = await Signal.create({ senderId, note }, { transaction })
      transaction.afterCommit(invalidateRadar)
      return serializeSignal(signal, true)
    })
  }

  async getSignalById(signalId: string, viewerId: string) {
    const signal = await Signal.findOne({
      where: { signalId, createdAt: activeSince() },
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
    const author = signal.senderId === viewerId
    if (!author) await eligibleSignal(signalId, viewerId)
    return serializeSignal(signal, author)
  }

  async registerSignalView(signalId: string, viewerId: string, { openingId, position }: OpenSignalInput) {
    return sequelize.transaction(async (transaction) => {
      const signal = await Signal.findOne({
        where: { signalId, createdAt: activeSince() },
        transaction,
        lock: transaction.LOCK.UPDATE,
      })
      if (!signal) throw boom.notFound("Signal not found")
      if (signal.senderId === viewerId) return
      await eligibleSignal(signalId, viewerId, transaction, position?.radius)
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

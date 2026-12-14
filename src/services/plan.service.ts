import { QueryTypes, Transaction, Op } from "sequelize"
import Boom from "@hapi/boom"
import { Event, sequelize, Subscription, SubscriptionPlan, User } from "../models"
import { conflict, forbidden, notFound, validationError } from "../utils/errors"
import { invalidateEvents } from "../config/realtime"

const closed = () => conflict("Plan is closed", "PLAN_CLOSED")

export async function checkCreation(userId: string, plan: boolean, transaction: Transaction) {
  // All plan creations for this account serialize even when it has no events yet.
  if (plan) await User.findByPk(userId, { attributes: ["userId"], transaction, lock: transaction.LOCK.UPDATE })
  const now = new Date()
  const subscription = await Subscription.findOne({
    where: { userId, status: "active", startDate: { [Op.lte]: now }, endDate: { [Op.gt]: now } },
    include: [{ model: SubscriptionPlan, as: "Plan", where: { isActive: true } }],
    order: [
      ["startDate", "DESC"],
      ["subscriptionId", "ASC"],
    ],
    transaction,
  })
  if (!plan) {
    if (subscription?.Plan.features?.canCreateEvents === false) throw forbidden("Event creation unavailable")
    return
  }
  if (!subscription || subscription.Plan.price <= 0 || subscription.Plan.name === "Free") {
    const active = await Event.count({
      where: { userId, eventType: "plan", publicationStatus: "published", endDate: { [Op.gt]: now } },
      transaction,
    })
    if (active) throw conflict("Active plan limit reached", "ACTIVE_PLAN_LIMIT")
  }
}

// This column is intentionally unmapped. Even unscoped ORM reads and RETURNING
// only retrieve ordinary event fields. Bind the invitation separately.
export async function setInvitation(eventId: string, url: string | null | undefined, transaction: Transaction) {
  if (url === undefined) return
  await sequelize.query("UPDATE events SET whatsapp_group_url=$2 WHERE event_id=$1 AND event_type='plan'", {
    bind: [eventId, url],
    transaction,
    logging: false,
  })
}

export function addMember(eventId: string, userId: string, transaction: Transaction) {
  return sequelize.query("INSERT INTO event_participants(event_id,user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", {
    bind: [eventId, userId],
    transaction,
  })
}

export async function members(eventId: string, userId: string, transaction: Transaction) {
  const [row] = await sequelize.query<{ total: number; joined: boolean }>(
    `
    SELECT count(*)::int AS total, coalesce(bool_or(user_id=$2),false) AS joined
    FROM event_participants WHERE event_id=$1`,
    { bind: [eventId, userId], transaction, type: QueryTypes.SELECT }
  )
  return row
}

async function lockPlan(eventId: string, userId: string, transaction: Transaction, writing = false) {
  const event = await Event.findByPk(eventId, { transaction, lock: transaction.LOCK.UPDATE })
  if (!event || event.eventType !== "plan" || (!event.isPublic && event.userId !== userId)) throw notFound()
  if (writing && event.publicationStatus === "cancelled") throw closed()
  if (event.publicationStatus !== "published") throw notFound()
  return event
}

export function ensureOpen(event: Event) {
  if (!event.endDate || event.endDate.getTime() <= Date.now()) throw closed()
}

export async function changeParticipation(eventId: string, userId: string, join: boolean, transaction: Transaction) {
  const event = await lockPlan(eventId, userId, transaction, true)
  ensureOpen(event)
  const { total, joined } = await members(eventId, userId, transaction)
  if (!join && event.userId === userId) throw forbidden("Organizers must cancel the plan")
  if (joined === join) return
  if (join) {
    if (total >= event.maxAttendees!) throw conflict("Plan is full", "PLAN_FULL")
    await addMember(eventId, userId, transaction)
  } else {
    await sequelize.query("DELETE FROM event_participants WHERE event_id=$1 AND user_id=$2", {
      bind: [eventId, userId],
      transaction,
    })
  }
  transaction.afterCommit(invalidateEvents)
}

export function planAccess(eventId: string, userId: string, invite: boolean) {
  return sequelize.transaction(async (transaction) => {
    const event = await lockPlan(eventId, userId, transaction)
    if (!(await members(eventId, userId, transaction)).joined) throw forbidden("Membership required")
    if (!invite) {
      return sequelize.query(
        `SELECT u.display_name AS "displayName", p.photo_url AS "photoUrl"
        FROM event_participants m JOIN users u USING(user_id) LEFT JOIN profiles p USING(user_id)
        WHERE m.event_id=$1 ORDER BY m.created_at,m.user_id`,
        { bind: [eventId], type: QueryTypes.SELECT, transaction }
      )
    }
    ensureOpen(event)
    const [row] = await sequelize.query<{ url: string | null }>(
      "SELECT whatsapp_group_url AS url FROM events WHERE event_id=$1",
      { bind: [eventId], transaction, type: QueryTypes.SELECT, logging: false }
    )
    if (!row.url) throw notFound("Group unavailable")
    return row
  })
}

export function cancelPlan(eventId: string, userId: string) {
  return sequelize.transaction(async (transaction) => {
    const event = await lockPlan(eventId, userId, transaction, true)
    if (event.userId !== userId) throw forbidden()
    await event.update({ publicationStatus: "cancelled" }, { transaction })
    await setInvitation(eventId, null, transaction)
    await sequelize.query(
      `INSERT INTO notifications(notification_id,user_id,type,message,is_read,created_at)
      SELECT gen_random_uuid(),m.user_id,'plan_cancelled',
        CASE WHEN p.language='en' THEN 'Plan cancelled: ' ELSE 'Se canceló el plan: ' END || $3,false,now()
      FROM event_participants m LEFT JOIN profiles p USING(user_id)
      WHERE m.event_id=$1 AND m.user_id<>$2`,
      { bind: [eventId, userId, event.title], transaction }
    )
    transaction.afterCommit(invalidateEvents)
    return { eventId, publicationStatus: "cancelled" }
  })
}

export function reportEvent(eventId: string, userId: string, reason: unknown) {
  if (typeof reason !== "string" || !reason.trim() || reason.length > 500) throw validationError("Invalid reason")
  return sequelize.transaction(async (transaction) => {
    await User.findByPk(userId, { attributes: ["userId"], transaction, lock: transaction.LOCK.UPDATE })
    const event = await Event.findByPk(eventId, { transaction, lock: transaction.LOCK.SHARE })
    if (!event || event.publicationStatus !== "published" || (!event.isPublic && event.userId !== userId))
      throw notFound()
    const [row] = await sequelize.query<{ total: number }>(
      "SELECT count(*)::int AS total FROM event_reports WHERE user_id=$1 AND created_at>now()-interval '1 hour'",
      { bind: [userId], type: QueryTypes.SELECT, transaction }
    )
    if (row.total >= 5) throw Boom.tooManyRequests()
    await sequelize.query("INSERT INTO event_reports(event_id,user_id,reason) VALUES($1,$2,$3)", {
      bind: [eventId, userId, reason.trim()],
      transaction,
    })
  })
}

export async function reviewReports(moderator: string, reportId?: string) {
  if (!reportId)
    return sequelize.query(
      `SELECT report_id AS "reportId",event_id AS "eventId",reason,created_at AS "createdAt"
    FROM event_reports WHERE reviewed_at IS NULL ORDER BY created_at LIMIT 100`,
      { type: QueryTypes.SELECT }
    )
  const [row] = await sequelize.query(
    `UPDATE event_reports SET reviewed_at=now(), reviewed_by=$1
    WHERE report_id=$2 AND reviewed_at IS NULL RETURNING report_id AS "reportId"`,
    { bind: [moderator, reportId], type: QueryTypes.SELECT }
  )
  if (!row) throw notFound()
  return row
}

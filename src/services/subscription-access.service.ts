import { Op, type Transaction } from "sequelize"
import { Subscription, SubscriptionPlan } from "../models"
import type { SubscriptionPlanAttributes } from "../interfaces/subscriptionPlan.interface"
import { forbidden } from "../utils/errors"

type Plan = Pick<SubscriptionPlanAttributes, "features" | "price" | "name"> | undefined

export async function getActivePlan(userId: string, transaction?: Transaction): Promise<Plan> {
  const now = new Date()
  const subscription = await Subscription.findOne({
    attributes: ["subscriptionId"],
    where: { userId, status: "active", startDate: { [Op.lte]: now }, endDate: { [Op.gt]: now } },
    include: [
      { model: SubscriptionPlan, as: "Plan", attributes: ["features", "price", "name"], where: { isActive: true } },
    ],
    order: [
      ["startDate", "DESC"],
      ["subscriptionId", "ASC"],
    ],
    transaction,
  })
  return subscription?.Plan
}

const defaultRangeKm = 10

export function searchRangeKm(plan: Plan) {
  const range = plan?.features?.filterRangeKm
  return typeof range === "number" && Number.isFinite(range) && range >= 0 ? range : defaultRangeKm
}

// Legacy plans without an explicit quota retain the basic allowance.
// Only an explicit null grants unlimited sends.
export function signalLimit(plan: Plan) {
  if (!plan) throw forbidden("No active subscription found")
  const limit = plan.features?.signalLimit
  if (limit === undefined) return 1
  if (limit === null) return null
  if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit <= 0) {
    throw forbidden("Signal sending unavailable")
  }
  return limit
}

export function assertEventCreation(plan: Plan) {
  // Ordinary event creation predates subscriptions and remains available without one.
  if (plan?.features?.canCreateEvents === false) throw forbidden("Event creation unavailable")
}

export const planPermissions = {
  signal: signalLimit,
  createEvent: assertEventCreation,
  advancedFilters(plan: Plan) {
    if (plan?.features?.advancedFilters !== true) throw forbidden("Advanced filters unavailable")
  },
  extendedRadius(plan: Plan) {
    if (searchRangeKm(plan) <= defaultRangeKm) throw forbidden("Extended radius unavailable")
  },
}

export type PlanFeature = keyof typeof planPermissions

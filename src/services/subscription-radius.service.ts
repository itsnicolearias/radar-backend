import type { Transaction } from "sequelize"
import { forbidden } from "../utils/errors"
import { getActivePlan, searchRangeKm } from "./subscription-access.service"

export async function getMaxSearchRadius(userId?: string, transaction?: Transaction) {
  const plan = userId ? await getActivePlan(userId, transaction) : undefined
  return searchRangeKm(plan) * 1000
}

export async function assertSearchRadius(radius: number, userId?: string) {
  const maxRadius = await getMaxSearchRadius(userId)
  if (radius > maxRadius) {
    throw forbidden(`Search radius exceeds the plan limit of ${maxRadius} meters`)
  }
}

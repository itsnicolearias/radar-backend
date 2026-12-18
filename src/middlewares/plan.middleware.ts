import type { RequestHandler } from "express"
import type { AuthRequest } from "./auth.middleware"
import { getActivePlan, planPermissions, type PlanFeature } from "../services/subscription-access.service"
import { unauthorized } from "../utils/errors"

// Check access before running the handler. Mutable quotas belong in the write transaction.
export function checkPlanLimits(feature: PlanFeature): RequestHandler {
  return async (req: AuthRequest, _res, next) => {
    try {
      if (!req.user) throw unauthorized()
      planPermissions[feature](await getActivePlan(req.user.userId))
      next()
    } catch (error) {
      next(error)
    }
  }
}

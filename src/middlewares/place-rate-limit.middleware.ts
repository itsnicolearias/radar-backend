import rateLimit from "express-rate-limit"
import type { NextFunction, Response } from "express"
import type { AuthRequest } from "./auth.middleware"

export const placeRateLimit = rateLimit({
  windowMs: 60_000,
  limit: 30,
  keyGenerator: (req: AuthRequest) => req.user!.userId,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { success: false, message: "Too many place lookups" },
})

export function geocodedEventRateLimit(req: AuthRequest, res: Response, next: NextFunction) {
  if (req.body?.locationSource === "geocoded") {
    return placeRateLimit(req, res, next)
  }
  return next()
}

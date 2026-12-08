import { RADAR_EVENT_OWNER_ID } from "../constants/event.constants"
import type { Request, Response, NextFunction } from "express"
import { verifyToken } from "../utils/jwt"
import { unauthorized } from "../utils/errors"

export interface AuthRequest extends Request {
  user?: {
    userId: string
    email: string
    firstName: string
  }
}

export const authenticate = (req: AuthRequest, _res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw unauthorized("No token provided")
    }

    const token = authHeader.substring(7)
    const decoded = verifyToken(token)

    if (decoded.userId === RADAR_EVENT_OWNER_ID) {
      throw unauthorized("Institutional accounts cannot authenticate")
    }

    req.user = decoded
    next()
  } catch (error) {
    next(unauthorized(error))
  }
}

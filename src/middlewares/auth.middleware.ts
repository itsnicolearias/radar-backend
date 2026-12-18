import type { Request, Response, NextFunction } from "express"
import { z } from "zod"
import User from "../models/user.model"
import { verifyToken } from "../utils/jwt"
import { unauthorized } from "../utils/errors"

export interface AuthRequest extends Request {
  user?: {
    sessionId?: string
    sessionVersion?: number
    userId: string
    email: string
    firstName: string
  }
}

const tokenUserId = z.string().uuid()

export async function verifyPersonalToken(token: string) {
  let decoded
  try {
    decoded = verifyToken(token)
  } catch {
    throw unauthorized("Invalid token")
  }
  if (!tokenUserId.safeParse(decoded?.userId).success) throw unauthorized("Invalid token")
  const user = await User.scope("personal").findByPk(decoded.userId, { attributes: ["userId","sessionVersion"] })
  if (!user || user.sessionVersion !== (decoded.sessionVersion ?? 0)) throw unauthorized("Invalid token")
  return decoded
}

export const authenticate = async (req: AuthRequest, _res: Response, next: NextFunction) => {
  try {
    const authHeader = req.headers.authorization

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      throw unauthorized("No token provided")
    }

    const token = authHeader.substring(7)
    req.user = await verifyPersonalToken(token)
    next()
  } catch (error) {
    next(error)
  }
}

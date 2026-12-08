import type { NextFunction, Response } from "express";
import type { AuthRequest } from "./auth.middleware";
import { config } from "../config/config";
import User from "../models/user.model";
import { forbidden } from "../utils/errors";

export async function requireEventModerator(req: AuthRequest, _res: Response, next: NextFunction) {
  try {
    const userId = req.user?.userId;
    if (!userId || !config.eventAdminUserIds.includes(userId)) {
      throw forbidden("Event moderator access required");
    }
    const moderator = await User.scope("personal").findByPk(userId, { attributes: ["isVerified"] });
    if (!moderator?.isVerified) {
      throw forbidden("Event moderator access required");
    }
    next();
  } catch (error) {
    next(error);
  }
}

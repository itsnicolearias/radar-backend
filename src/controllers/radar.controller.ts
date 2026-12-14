import type { Response, NextFunction } from "express"
import type { AuthRequest } from "../middlewares/auth.middleware"
import * as radarService from "../services/radar.service"

export const getNearby = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.userId

    if (!userId) {
      return res.status(401).json({
        success: false,
        message: "Unauthorized",
      })
    }

    const nearbyData = await radarService.getNearbyAll(userId, req.query,req.user?.sessionId)

    return res.status(200).json({
      success: true,
      data: nearbyData,
    })
  } catch (error) {
    return next(error)
  }
}

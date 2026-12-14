import type { getNearbyAll } from "../services/radar.service"

export type IRadarNearbyResponse = Awaited<ReturnType<typeof getNearbyAll>>
export type IRadarUserResponse = IRadarNearbyResponse["users"][number]
export type IRadarUserProfile = IRadarUserResponse["Profile"]

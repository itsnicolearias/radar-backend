import type { EventAttributes } from "./event.interface"
import type { ISignalResponse } from "./signal.interface"
import type { IUserPublicContext } from "./user.interface"
import type { Proximity } from "../services/radar-proximity"

export type IRadarUserResponse = IUserPublicContext & Proximity

export interface IRadarNearbyResponse {
  users: IRadarUserResponse[]
  events: (EventAttributes & { distance?: number })[]
  signals: (ISignalResponse & Proximity)[]
}

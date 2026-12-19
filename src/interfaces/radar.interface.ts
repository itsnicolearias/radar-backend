import type { EventAttributes } from "./event.interface"
import type { ISignalResponse } from "./signal.interface"
import type { IUserPublicContext } from "./user.interface"

export interface IRadarUserResponse extends IUserPublicContext {
  lastLatitude: null
  lastLongitude: null
  distance: number
}

export interface IRadarSignalResponse extends Omit<ISignalResponse, "updatedAt"> {
  distance: number
  Sender: {
    userId: string
    displayName: string | null
    Profile: { photoUrl: string | null }
  }
}

export interface IRadarNearbyResponse {
  users: IRadarUserResponse[]
  events: (EventAttributes & { distance?: number })[]
  signals: IRadarSignalResponse[]
}

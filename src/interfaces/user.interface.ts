import type { AccountType } from "../constants/account.constants"
import { Profile } from "../models"
import { IProfileResponse } from "./profile.interface"

export interface IUserResponse {
  userId: string
  accountType: AccountType
  firstName: string
  lastName: string
  email: string
  username: string | null
  radarInvitePending: boolean
  displayName: string | null
  birthDate: Date | null
  isVerified: boolean
  emailVerificationRequired: boolean
  invisibleMode: boolean
  isVisible: boolean
  lastLatitude: number | null
  lastLongitude: number | null
  lastSeenAt: Date | null
  createdAt: Date
  updatedAt: Date
  Profile?: IProfileResponse
}

export interface IUpdateLocationResponse {
  isVisible: boolean
  invisibleMode: boolean
  userId: string
  latitude: number | null
  longitude: number | null
  lastSeenAt: Date
}

export interface IUpdateUserResponse {
  emailVerificationRequired: boolean
  userId: string
  firstName: string
  lastName: string
  email: string
  displayName: string | null
  birthDate: Date | null
  invisibleMode: boolean
  isVisible: boolean
}

export interface IToggleVisibilityResponse {
  userId: string
  isVisible: boolean
}

export interface UserAttributes {
  userId: string;
  firstName: string;
  lastName: string;
  email: string;
  username?: string | null;
  radarInvitePending?: boolean;
  accountType: AccountType;
  passwordHash: string | null;
  googleId?: string | null;
  displayName?: string | null;
  birthDate?: Date | null;
  isVerified: boolean;
  emailVerificationToken?: string | null;
  invisibleMode: boolean;
  isVisible: boolean;
  lastLatitude?: number | null;
  lastLongitude?: number | null;
  lastSeenAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
  Profile?: Profile;
}

export interface UserCreationAttributes extends Omit<UserAttributes, 'userId' | 'accountType'>, Record<string, unknown> {
  accountType?: AccountType;
}

export interface IUserPublicContext {
  userId: string;
  username: string | null;
  displayName: string | null;
  Profile: Pick<IProfileResponse, "photoUrl" | "bio" | "age" | "interests" | "province" | "showAge" | "showLocation"> | null;
}

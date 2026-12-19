export interface IAuthResponse {
  token: string
  user: {
    userId: string
    firstName: string
    lastName: string
    email: string
    isVerified: boolean
    emailVerificationRequired: boolean
    isVisible: boolean
    invisibleMode: boolean
    displayName: string | null
    birthDate: Date | null
    language?: string
    username?: string | null
    radarInvitePending?: boolean
  }
}

export interface IResendVerificationEmailResponse {
  message: string
}

export interface IVerifyEmailResponse {
  message: string
  user: Omit<IAuthResponse["user"], "isVisible" | "invisibleMode" | "emailVerificationRequired">
}

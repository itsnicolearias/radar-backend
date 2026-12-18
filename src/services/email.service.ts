import { sendEmail } from "../config/email"
import { verifyEmailTemplate } from "../emails/templates/verifyEmail"
import { Profile } from "../models"
import { DEFAULT_LANGUAGE } from "../interfaces/profile.interface"
import type { SupportedLanguage } from "../interfaces/profile.interface"

interface SendVerificationEmailParams {
  userId: string
  to: string
  userName: string
  verificationUrl: string
}

const resolveProfileLanguage = async (userId: string): Promise<SupportedLanguage> => {
  const profile = await Profile.findOne({
    where: { userId },
    attributes: ["language"],
  })

  return profile?.language ?? DEFAULT_LANGUAGE
}

export const sendVerificationEmail = async ({
  userId,
  to,
  userName,
  verificationUrl,
}: SendVerificationEmailParams): Promise<void> => {
  const language = await resolveProfileLanguage(userId)
  const template = await verifyEmailTemplate({
    userName,
    verificationUrl,
    language,
  })

  await sendEmail({
    to,
    subject: template.subject,
    html: template.html,
  })
}

export async function sendPasswordEmail(
  user: { userId: string; email: string },
  reset?: { origin: string; token: string }
) {
  const language = await resolveProfileLanguage(user.userId)
  const en = language === "en"
  const subject = reset
    ? en
      ? "Reset your Radar password"
      : "Restablecé tu contraseña de Radar"
    : en
      ? "Your Radar password changed"
      : "Cambiaste tu contraseña de Radar"
  const message = reset
    ? en
      ? "This link expires in 30 minutes. If you didn't request it, ignore this email."
      : "El enlace vence en 30 minutos. Si no lo pediste, ignorá este correo."
    : en
      ? "Your previous sessions have been closed. If this wasn't you, reset your password immediately."
      : "Cerramos tus sesiones anteriores. Si no fuiste vos, restablecé tu contraseña de inmediato."
  const link = reset ? `<a href="${reset.origin}/${language}/reset-password#token=${reset.token}">${subject}</a>` : ""
  await sendEmail({ to: user.email, subject, html: `<h1>${subject}</h1><p>${message}</p>${link}` })
}

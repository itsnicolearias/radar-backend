import { createHash, randomBytes } from "node:crypto"
import bcrypt from "bcrypt"
import { QueryTypes } from "sequelize"
import { config } from "../config/config"
import { disconnectAccount } from "../config/realtime"
import { sequelize, User } from "../models"
import { badRequest } from "@hapi/boom"
import logger from "../utils/logger"
import { sendPasswordEmail } from "./email.service"

const digest = (value: string) => createHash("sha256").update(value).digest("hex")

export async function expirePasswordResets() {
  await sequelize.query("DELETE FROM password_resets WHERE expires_at<=now()")
}

export async function requestReset(email: string) {
  const token = randomBytes(32).toString("hex")
  const origin = new URL(config.clientUrl)
  if (origin.protocol !== "https:" || origin.username || origin.password) throw new Error("Invalid CLIENT_URL")
  const user = await sequelize.transaction(async (transaction) => {
    const account = await User.scope("personal").findOne({
      where: { email },
      attributes: ["userId", "email"],
      transaction,
      lock: transaction.LOCK.UPDATE,
    })
    if (!account) return
    await sequelize.query(
      `INSERT INTO password_resets(user_id,token_hash,expires_at)
      VALUES($1,$2,clock_timestamp()+interval '30 minutes')
      ON CONFLICT(user_id) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at`,
      { bind: [account.userId, digest(token)], transaction }
    )
    return account
  })
  if (user)
    void sendPasswordEmail(user, { origin: origin.origin, token }).catch(() =>
      logger.error("Password reset email failed")
    )
}

export async function resetPassword(token: string, password: string) {
  const hash = digest(token)
  const invalid = () => badRequest("Invalid or expired reset link", { code: "RESET_INVALID" })
  const [candidate] = await sequelize.query<{ userId: string }>(
    'SELECT user_id AS "userId" FROM password_resets WHERE token_hash=$1 AND expires_at>now()',
    { type: QueryTypes.SELECT, bind: [hash] }
  )
  if (!candidate) throw invalid()
  const passwordHash = await bcrypt.hash(password, 10)
  const user = await sequelize.transaction(async (transaction) => {
    // Issue and consume always take locks in the same order.
    const account = await User.scope("personal").findByPk(candidate.userId, {
      transaction,
      lock: transaction.LOCK.UPDATE,
    })
    if (!account) throw invalid()
    const consumed = await sequelize.query(
      `DELETE FROM password_resets
      WHERE user_id=$1 AND token_hash=$2 AND expires_at>clock_timestamp() RETURNING user_id`,
      { type: QueryTypes.SELECT, bind: [account.userId, hash], transaction }
    )
    if (!consumed.length) throw invalid()
    await account.update({ passwordHash, sessionVersion: account.sessionVersion + 1 }, { transaction })
    return account
  })
  disconnectAccount(user.userId)
  await sendPasswordEmail(user).catch(() => logger.error("Password confirmation email failed"))
}

import { Router } from "express"
import * as authController from "../controllers/auth.controller"
import { validate } from "../middlewares/validation.middleware"
import { registerUserSchema, loginUserSchema, resendVerificationEmailSchema } from "../schemas/auth.schema"
import { googleAuthLimiter, resendVerificationLimiter } from "../middlewares/rateLimit.middleware"

import { rateLimit } from "express-rate-limit"
import { z } from "zod"
import { requestReset, resetPassword } from "../services/password.service"
import { setTimeout as delay } from "node:timers/promises"
import { tooManyRequests } from "@hapi/boom"

import { authenticate, type AuthRequest } from "../middlewares/auth.middleware"
import { disconnectSession } from "../config/realtime"
import { revokePresence } from "../services/radar-presence.service"

const router = Router()
router.post("/logout", authenticate, async (req: AuthRequest, res, next) => {
  try {
    const { userId, sessionId = "legacy" } = req.user!
    disconnectSession(userId, sessionId)
    await revokePresence(userId, sessionId)
    res.sendStatus(204)
  } catch (error) {
    next(error)
  }
})
const resetOriginLimit = rateLimit({
  windowMs: 900000,
  limit: 30,
  handler: (_req, _res, next) => next(tooManyRequests()),
})
const resetAccountLimit = rateLimit({
  windowMs: 900000,
  limit: 5,
  keyGenerator: (req) => req.body.email.toLowerCase(),
  handler: (_req, _res, next) => next(tooManyRequests()),
})
router.post(
  "/forgot-password",
  resetOriginLimit,
  validate(resendVerificationEmailSchema),
  resetAccountLimit,
  async (req, res, next) => {
    try {
      await Promise.all([requestReset(req.body.email), delay(250)])
      res.json({ success: true, message: "If the account exists, we sent a reset link" })
    } catch (error) {
      next(error)
    }
  }
)
const resetSchema = z.object({
  token: z.string().regex(/^[a-f0-9]{64}$/),
  newPassword: registerUserSchema.shape.password,
})
router.post("/reset-password", resetOriginLimit, validate(resetSchema), async (req, res, next) => {
  try {
    await resetPassword(req.body.token, req.body.newPassword)
    res.json({ success: true })
  } catch (error) {
    next(error)
  }
})

/**
 * @swagger
 * /api/auth/register:
 *   post:
 *     summary: Register a new user
 *     tags: [Auth]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - firstName
 *               - lastName
 *               - email
 *               - password
 *               - language
 *             properties:
 *               firstName:
 *                 type: string
 *                 example: John
 *               lastName:
 *                 type: string
 *                 example: Doe
 *               email:
 *                 type: string
 *                 format: email
 *                 example: john.doe@example.com
 *               password:
 *                 type: string
 *                 format: password
 *                 example: SecurePass123!
 *               language:
 *                 type: string
 *                 enum: [en, es, fr, de, it]
 *                 example: en
 *     responses:
 *       201:
 *         description: User registered successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: object
 *                   properties:
 *                     user:
 *                       $ref: '#/components/schemas/User'
 *                     token:
 *                       type: string
 *       400:
 *         description: Validation error
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 */
router.post("/register", validate(registerUserSchema), authController.register)

/**
 * @swagger
 * /api/auth/login:
 *   post:
 *     summary: Login user
 *     tags: [Auth]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - email
 *               - password
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *                 example: john.doe@example.com
 *               password:
 *                 type: string
 *                 format: password
 *                 example: SecurePass123!
 *     responses:
 *       200:
 *         description: Login successful
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: object
 *                   properties:
 *                     user:
 *                       $ref: '#/components/schemas/User'
 *                     token:
 *                       type: string
 *       401:
 *         description: Invalid credentials
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 */
router.post("/login", validate(loginUserSchema), authController.login)

/**
 * @swagger
 * /api/auth/resend-verification:
 *   post:
 *     summary: Resend verification email
 *     tags: [Auth]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - email
 *             properties:
 *               email:
 *                 type: string
 *                 format: email
 *     responses:
 *       200:
 *         description: Verification email sent
 *       400:
 *         description: Email already verified
 *       404:
 *         description: User not found
 */
router.post(
  "/resend-verification",
  resendVerificationLimiter,
  validate(resendVerificationEmailSchema),
  authController.resendVerificationEmail
)

/**
 * @swagger
 * /api/auth/verify-email/{token}:
 *   get:
 *     summary: Verify user email
 *     tags: [Auth]
 *     security: []
 *     parameters:
 *       - in: path
 *         name: token
 *         required: true
 *         schema:
 *           type: string
 *         description: Email verification token
 *     responses:
 *       200:
 *         description: Email verified successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: object
 *                   properties:
 *                     message:
 *                       type: string
 *                     user:
 *                       $ref: '#/components/schemas/User'
 *       404:
 *         description: Invalid or expired token
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 */
router.get("/verify-email/:token", authController.verifyEmail)

/**
 * @swagger
 * components:
 *   schemas:
 *     GoogleSession:
 *       type: object
 *       properties:
 *         success: { type: boolean, example: true }
 *         data:
 *           type: object
 *           required: [token, user, isNewUser]
 *           properties:
 *             token: { type: string, description: Radar JWT }
 *             user:
 *               $ref: '#/components/schemas/User'
 *             isNewUser: { type: boolean }
 *     GoogleAuthError:
 *       type: object
 *       properties:
 *         success: { type: boolean, example: false }
 *         message: { type: string }
 *         code:
 *           type: string
 *           enum: [GOOGLE_LINK_REQUIRED, GOOGLE_IDENTITY_CONFLICT, TERMS_REQUIRED, REGISTRATION_INCOMPLETE, EMAIL_VERIFICATION_REQUIRED]
 * /api/auth/google:
 *   post:
 *     summary: Sign in or create a personal account with Google Identity Services
 *     tags: [Auth]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             additionalProperties: false
 *             required: [idToken]
 *             properties:
 *               idToken: { type: string, maxLength: 8192, description: Google credential ID token }
 *               acceptedTerms: { type: boolean, description: Must be true for first registration }
 *               firstName: { type: string, maxLength: 100, description: Required if Google omits given_name }
 *               lastName: { type: string, maxLength: 100, description: Required if Google omits family_name }
 *               language: { type: string, enum: [es, en], default: es }
 *     responses:
 *       200:
 *         description: Existing account (isNewUser false)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/GoogleSession' }
 *       201:
 *         description: New account (isNewUser true)
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/GoogleSession' }
 *       401:
 *         description: Invalid or expired credential
 *       403:
 *         description: Institutional or reserved account
 *       409:
 *         description: GOOGLE_LINK_REQUIRED (sign in by password and link) or GOOGLE_IDENTITY_CONFLICT
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/GoogleAuthError' }
 *       422:
 *         description: Invalid body, TERMS_REQUIRED or REGISTRATION_INCOMPLETE
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/GoogleAuthError' }
 *       429:
 *         description: Too many attempts
 *       503:
 *         description: Google authentication disabled or unavailable
 */
router.post("/google", googleAuthLimiter, authController.google)

/**
 * @swagger
 * /api/auth/google/link:
 *   post:
 *     summary: Link Google to a verified personal account using its current password and matching email
 *     tags: [Auth]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             additionalProperties: false
 *             required: [idToken, password]
 *             properties:
 *               idToken: { type: string, maxLength: 8192 }
 *               password: { type: string, format: password, maxLength: 1024 }
 *     responses:
 *       200:
 *         description: Google linked to the current account
 *         content:
 *           application/json:
 *             example: { success: true, data: { linked: true } }
 *       401:
 *         description: Invalid Radar session, password or Google ID token
 *       403:
 *         description: EMAIL_VERIFICATION_REQUIRED, mismatched email or reserved account
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/GoogleAuthError' }
 *       409:
 *         description: GOOGLE_IDENTITY_CONFLICT
 *       422:
 *         description: Invalid request body
 *       429:
 *         description: Too many attempts
 *       503:
 *         description: Google authentication disabled or unavailable
 */
router.post("/google/link", googleAuthLimiter, authenticate, authController.linkGoogle)

export default router

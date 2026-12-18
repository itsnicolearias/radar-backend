import { Router } from "express"
import * as userController from "../controllers/user.controller"
import { authenticate } from "../middlewares/auth.middleware"
import { validate } from "../middlewares/validation.middleware"
import {
  updateLocationSchema,
  updateUserSchema,
  toggleVisibilitySchema,
  userSearchSchema,
} from "../schemas/user.schema"

import type { AuthRequest } from "../middlewares/auth.middleware"
import { completeOnboarding } from "../services/user.service"

const router = Router()
// Older clients clear their session on backgrounding. This is not a visibility preference.
router.delete("/location", authenticate, (_req, res) => res.sendStatus(204))
router.patch("/onboarding/complete", authenticate, (req: AuthRequest, res, next) => {
  completeOnboarding(req.user!.userId)
    .then((data) => res.json({ success: true, data }))
    .catch(next)
})

/**
 * @swagger
 * /api/users:
 *   get:
 *     summary: Obtain loggued user
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: User obtained successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   $ref: '#/components/schemas/User'
 *       401:
 *         description: Unauthorized
 */
router.get("/", authenticate, userController.getUser)

/**
 * @swagger
 * /api/users:
 *   patch:
 *     summary: Update loggued user
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *              $ref: '#/components/schemas/User'
 *     responses:
 *       200:
 *         description: User updated successfully
 *       403:
 *         description: Forbidden
 */
router.patch("/", authenticate, validate(updateUserSchema), userController.updateUser)

/**
 * @swagger
 * /api/users/location:
 *   patch:
 *     summary: Save a private, persistent position from an authorized measurement
 *     description: Requires a confirmed display name. Ordinary updates require an already visible account. The position does not expire on logout or inactivity.
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - latitude
 *               - longitude
 *             properties:
 *               latitude:
 *                 type: number
 *                 minimum: -90
 *                 maximum: 90
 *                 example: 37.7749
 *               longitude:
 *                 type: number
 *                 minimum: -180
 *                 maximum: 180
 *                 example: -122.4194
 *               activateRadar:
 *                 type: boolean
 *                 default: false
 *                 description: Explicitly activate Radar together with this position. Cannot override invisible mode.
 *     responses:
 *       200:
 *         description: Location saved
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     userId: { type: string, format: uuid }
 *                     isVisible: { type: boolean }
 *                     invisibleMode: { type: boolean }
 *       401:
 *         description: Invalid session
 *       403:
 *         description: Account hidden or verification required
 *       422:
 *         description: Invalid position, activation flag or missing display name
 */
router.patch("/location", authenticate, validate(updateLocationSchema), userController.updateLocation)

/**
 * @swagger
 * /api/users/visibility:
 *   patch:
 *     summary: Set visibility for every device
 *     description: Turning visibility on allows reuse of the last saved position. Turning it off immediately hides people and signals and blocks location writes.
 *     tags: [Users]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - isVisible
 *             properties:
 *               isVisible:
 *                 type: boolean
 *     responses:
 *       200:
 *         description: Visibility updated successfully
 *       403:
 *         description: Forbidden
 */
router.patch("/visibility", authenticate, validate(toggleVisibilitySchema), userController.toggleVisibility)

router.patch("/radar-invite/complete", authenticate, userController.completeRadarInvite)
router.get("/search", authenticate, validate(userSearchSchema), userController.searchUsers)
router.get("/:userId/context", authenticate, userController.getPublicUserContext)

export default router

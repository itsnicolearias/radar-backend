import { Router } from "express"
import * as userController from "../controllers/user.controller"
import { authenticate } from "../middlewares/auth.middleware"
import { validate } from "../middlewares/validation.middleware"
import { updateLocationSchema, updateUserSchema, toggleVisibilitySchema, userSearchSchema } from "../schemas/user.schema"

const router = Router()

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
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/User'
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
 *     summary: Update user location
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
 *                 example: 37.7749
 *               longitude:
 *                 type: number
 *                 example: -122.4194
 *               activateRadar:
 *                 type: boolean
 *                 default: false
 *                 description: Explicitly activate using this measurement. Requires noticeVersion.
 *               noticeVersion:
 *                 type: string
 *                 enum: [radar-visibility-v1]
 *     responses:
 *       200:
 *         description: Returns the caller's position, lastSeenAt, isVisible and invisibleMode.
 *       403:
 *         description: Activation blocked by invisible mode, missing nickname or verification policy.
 *       422:
 *         description: Invalid coordinates or activation notice.
 */
router.patch("/location", authenticate, validate(updateLocationSchema), userController.updateLocation)

/**
 * @swagger
 * /api/users/visibility:
 *   patch:
 *     summary: Toggle user visibility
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

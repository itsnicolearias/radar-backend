import { Router } from "express"
import * as profileController from "../controllers/profile.controller"
import ProfileViewController from "../controllers/profileView.controller"
import { authenticate } from "../middlewares/auth.middleware"
import { validate } from "../middlewares/validation.middleware"
import { updateProfileSchema } from "../schemas/profile.schema"
import { viewProfileSchema } from "../schemas/profileView.schema"
import { receiveProfileImage } from "../middlewares/profile-image-upload.middleware"

const router = Router()

/**
 * @swagger
 * /api/profile:
 *   get:
 *     summary: Get my profile
 *     tags: [Settings]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Profile obtained successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   allOf:
 *                     - $ref: '#/components/schemas/Profile'
 *                     - type: object
 *                       properties:
 *                         User:
 *                           $ref: '#/components/schemas/User'
 *       401:
 *         description: Unauthorized
 */
router.get("/", authenticate, profileController.getProfile)

/**
 * @swagger
 * /api/profile:
 *   patch:
 *     summary: Update my profile
 *     description: User.displayName alone is valid. Saving a nickname never activates Radar.
 *     tags: [Settings]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               Profile:
 *                 $ref: '#/components/schemas/Profile'
 *               User:
 *                 $ref: '#/components/schemas/User'
 *
 *     responses:
 *       200:
 *         description: Profile updated successful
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
 *                     Profile:
 *                       $ref: '#/components/schemas/Profile'
 *                     User:
 *                       $ref: '#/components/schemas/User'
 *       401:
 *         description: Invalid credentials
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Error'
 */
router.patch("/", authenticate, validate(updateProfileSchema), profileController.updateProfile)
router.post("/photo", authenticate, receiveProfileImage, profileController.updateProfilePhoto)
router.delete("/", authenticate, profileController.deleteProfile)

/**
 * @swagger
 * /api/profile/views:
 *   post:
 *     summary: Record a profile view
 *     tags: [Profiles]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               viewedId:
 *                 type: integer
 *     responses:
 *       201:
 *         description: Profile view recorded successfully
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: User not found
 */
router.post("/views", authenticate, validate(viewProfileSchema), ProfileViewController.viewProfile)

/**
 * @swagger
 * /api/profile/views:
 *   get:
 *     summary: Get users who viewed my profile
 *     tags: [Profiles]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Profile views retrieved successfully
 *       401:
 *         description: Unauthorized
 *       404:
 *         description: User not found
 */
router.get("/views", authenticate, ProfileViewController.getProfileViews)

export default router

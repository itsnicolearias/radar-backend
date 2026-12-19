import { Router } from "express"
import * as radarController from "../controllers/radar.controller"
import { authenticate } from "../middlewares/auth.middleware"

const router = Router()

/**
 * @swagger
 * components:
 *   schemas:
 *     RadarProximity:
 *       type: object
 *       required: [distance]
 *       properties:
 *         distance:
 *           type: number
 *           minimum: 50
 *           readOnly: true
 *           description: Distance in meters, floored at 50 only after filtering, ordering and limiting results.
 *     RadarUser:
 *       allOf:
 *         - $ref: '#/components/schemas/RadarProximity'
 *         - type: object
 *           required: [userId, lastLatitude, lastLongitude]
 *           properties:
 *             lastLatitude: { type: number, nullable: true, enum: [null], readOnly: true }
 *             lastLongitude: { type: number, nullable: true, enum: [null], readOnly: true }
 *             userId: { type: string, format: uuid }
 *             username: { type: string, nullable: true }
 *             displayName: { type: string, nullable: true }
 *             Profile:
 *               type: object
 *               properties:
 *                 photoUrl: { type: string, nullable: true }
 *                 bio: { type: string, nullable: true }
 *                 age: { type: integer, nullable: true }
 *                 interests: { type: array, items: { type: string }, nullable: true }
 *                 province: { type: string, nullable: true }
 *                 showAge: { type: boolean }
 *                 showLocation: { type: boolean, description: Controls province visibility only. }
 * /api/radar/nearby:
 *   get:
 *     summary: Get nearby users, events, and signals
 *     description: PostGIS filters by actual distance. Up to 50 users are ordered by distance then user ID. Up to 50 signals are ordered newest first. Both report at least 50 meters even for a smaller radius. User coordinates are always null. Event venues retain precise coordinates and distance. Events are visible from exactly 24 hours before the start until the end. Public events and the organizer's own private events are ordered by distance and event ID.
 *     tags: [Radar]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: latitude
 *         required: true
 *         schema:
 *           type: number
 *         description: Current latitude
 *       - in: query
 *         name: longitude
 *         required: true
 *         schema:
 *           type: number
 *         description: Current longitude
 *       - in: query
 *         name: radius
 *         schema:
 *           type: number
 *           default: 1000
 *           minimum: 0
 *           exclusiveMinimum: true
 *           maximum: 50000
 *         description: Search radius in meters, limited by the caller's subscription plan.
 *     responses:
 *       200:
 *         description: An object containing lists of nearby users, events, and signals
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: object
 *                   properties:
 *                     users:
 *                       type: array
 *                       items:
 *                         $ref: '#/components/schemas/RadarUser'
 *                     events:
 *                       type: array
 *                       items:
 *                         $ref: '#/components/schemas/Event'
 *                     signals:
 *                       type: array
 *                       items:
 *                         allOf:
 *                           - $ref: '#/components/schemas/Signal'
 *                           - $ref: '#/components/schemas/RadarProximity'
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: The radius exceeds the subscription plan limit.
 *       422:
 *         description: Invalid coordinates or radius.
 */
router.get("/nearby", authenticate, radarController.getNearby)

export default router

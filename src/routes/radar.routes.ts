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
 *       properties:
 *         distanceBand:
 *           type: string
 *           nullable: true
 *           enum: [under_1km, 1_5km, 5_10km, 10_25km, 25km_plus, null]
 *           description: Approximate distance between grid cells. Hidden when showLocation is false.
 *         sector:
 *           type: string
 *           nullable: true
 *           enum: [N, NE, E, SE, S, SW, W, NW, null]
 *           description: Approximate direction. Null for nearby or hidden locations.
 *     RadarUser:
 *       allOf:
 *         - $ref: '#/components/schemas/RadarProximity'
 *         - type: object
 *           properties:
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
 *                 showLocation: { type: boolean }
 * /api/radar/nearby:
 *   get:
 *     summary: Get nearby users, events, and signals
 *     description: Users and signals use an approximately 1.1 km grid. Only event venues retain precise coordinates and distance. Events are visible from exactly 24 hours before the start until the end. Public events and the organizer's own private events are ordered by distance and event ID.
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

import { Router } from "express"
import * as radarController from "../controllers/radar.controller"
import { authenticate } from "../middlewares/auth.middleware"

const router = Router()

/**
 * @swagger
 * /api/radar/nearby:
 *   get:
 *     summary: Get nearby users, events, and signals
 *     description: People and signals use the visible observer's last authorized account position, regardless of its age. Only signals expire after 24 hours. Events use the requested coordinates. Sort all markers by rank and overlay signals on their senders. Events are visible from exactly 24 hours before the start until the end. Public events and the organizer's own private events are ordered by distance and event ID.
 *     tags: [Radar]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: latitude
 *         required: true
 *         schema:
 *           type: number
 *         description: Event search latitude
 *       - in: query
 *         name: longitude
 *         required: true
 *         schema:
 *           type: number
 *         description: Event search longitude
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
 *                     total: { type: integer }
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
 *                         $ref: '#/components/schemas/Signal'
 *       401:
 *         description: Unauthorized
 *       403:
 *         description: The radius exceeds the subscription plan limit.
 *       422:
 *         description: Invalid coordinates or radius.
 */
router.get("/nearby", authenticate, radarController.getNearby)

export default router

import { Router } from "express"
import eventController from "../controllers/event.controller"
import { eventIdSchema } from "../schemas/event.schema"
import { badRequest } from "../utils/errors"
import { geocodedEventRateLimit } from "../middlewares/place-rate-limit.middleware"
import { authenticate } from "../middlewares/auth.middleware"
import { checkPlanLimits } from "../middlewares/plan.middleware"
import { receiveEventCover } from "../middlewares/profile-image-upload.middleware"

import { cancelPlan, planAccess, reportEvent, reviewReports } from "../services/plan.service"
import { requireEventModerator } from "../middlewares/event-moderator.middleware"
import type { AuthRequest } from "../middlewares/auth.middleware"
import eventService from "../services/event.service"
import type { RequestHandler } from "express"

const router = Router()
const optional: RequestHandler = (req, res, next) =>
  req.headers.authorization === undefined ? next() : authenticate(req, res, next)
function action(handler: (_eventId: string, _userId: string, _req: AuthRequest) => Promise<unknown>): RequestHandler {
  return (req: AuthRequest, res, next) => {
    handler(req.params.eventId, req.user!.userId, req)
      .then((result) => (result === undefined ? res.status(204).end() : res.json(result)))
      .catch(next)
  }
}
router.get(
  "/reports",
  authenticate,
  requireEventModerator,
  action((_, id) => reviewReports(id))
)
router.patch(
  "/reports/:reportId",
  authenticate,
  requireEventModerator,
  action(async (_, id, req) => {
    if (!eventIdSchema.safeParse(req.params.reportId).success) throw badRequest()
    return reviewReports(id, req.params.reportId)
  })
)
router.post(
  "/:eventId/join",
  authenticate,
  action((id, user) => eventService.participation(id, user, true))
)
router.delete(
  "/:eventId/join",
  authenticate,
  action((id, user) => eventService.participation(id, user, false))
)
router.post("/:eventId/cancel", authenticate, action(cancelPlan))
router.get(
  "/:eventId/participants",
  authenticate,
  action((id, user) => planAccess(id, user, false))
)
router.get(
  "/:eventId/whatsapp",
  authenticate,
  action((id, user) => planAccess(id, user, true))
)
router.post(
  "/:eventId/report",
  authenticate,
  action((id, user, req) => reportEvent(id, user, req.body?.reason))
)

router.param("eventId", (_req, _res, next, eventId) => {
  if (!eventIdSchema.safeParse(eventId).success) {
    return next(badRequest("eventId must be a UUID"))
  }
  return next()
})

/**
 * @swagger
 * /api/events:
 *   post:
 *     summary: Create a new event
 *     tags: [Events]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/CreateEvent'
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [event, image]
 *             properties:
 *               event:
 *                 type: string
 *                 description: JSON-encoded CreateEvent payload
 *               image:
 *                 type: string
 *                 format: binary
 *                 description: JPEG, PNG, or WebP cover up to 5 MB
 *     responses:
 *       201:
 *         description: The event was successfully created
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Event'
 *       403:
 *         description: Ordinary event creation is disabled for this subscription.
 *       409:
 *         $ref: '#/components/responses/PlanConflict'
 *       422:
 *         description: Invalid event data
 *   get:
 *     summary: List upcoming and in-progress events
 *     description: Public by default. Owned and joined require authentication. Sorted by distance with GPS or next active session, then event ID. Date bounds are inclusive in local time. Guests receive up to 50 rows per page.
 *     security:
 *       - {}
 *       - bearerAuth: []
 *     tags: [Events]
 *     parameters:
 *       - { in: query, name: eventType, schema: { type: string, enum: [event, plan] } }
 *       - { in: query, name: scope, schema: { type: string, enum: [public, organized, joined] } }
 *       - { in: query, name: city, schema: { type: string }, example: Santa Fe }
 *       - { in: query, name: zone, schema: { type: string } }
 *       - { in: query, name: availability, schema: { type: string, enum: [open, full] } }
 *       - { in: query, name: day, schema: { type: string, format: date } }
 *       - { in: query, name: from, schema: { type: string, format: date } }
 *       - { in: query, name: to, schema: { type: string, format: date } }
 *       - in: query
 *         name: latitude
 *         description: Origin latitude. Supply latitude, longitude and radius together.
 *         schema:
 *           type: number
 *           minimum: -90
 *           maximum: 90
 *       - in: query
 *         name: longitude
 *         description: Origin longitude. Supply latitude, longitude and radius together.
 *         schema:
 *           type: number
 *           minimum: -180
 *           maximum: 180
 *       - in: query
 *         name: radius
 *         description: Radius in meters. The caller's subscription limits the radius, with the Free limit for anonymous callers.
 *         schema:
 *           type: number
 *           minimum: 0
 *           exclusiveMinimum: true
 *           maximum: 50000
 *       - in: query
 *         name: category
 *         description: Exact category filter.
 *         schema:
 *           type: string
 *           minLength: 1
 *           maxLength: 255
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           minimum: 1
 *           default: 1
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           minimum: 1
 *           default: 10
 *       - in: query
 *         name: all
 *         description: Legacy array including own private activities with authentication. Guests get pages of 50.
 *         schema:
 *           type: boolean
 *           default: false
 *     responses:
 *       200:
 *         description: Filtered events and total matching count when paginated, or a filtered array for all=true.
 *         content:
 *           application/json:
 *             schema:
 *               oneOf:
 *                 - type: object
 *                   required: [rows, count]
 *                   properties:
 *                     rows:
 *                       type: array
 *                       items:
 *                         $ref: '#/components/schemas/Event'
 *                     count:
 *                       type: integer
 *                 - type: array
 *                   items:
 *                     $ref: '#/components/schemas/Event'
 *       400:
 *         description: Invalid query parameters or incomplete geographic filters.
 *       401:
 *         description: Invalid authorization token.
 *       403:
 *         description: The radius exceeds the subscription plan limit.
 */
const requireEventCreation = checkPlanLimits("createEvent")
router.post(
  "/",
  authenticate,
  receiveEventCover,
  // Meetup plans have their own quota, independent of ordinary event creation.
  (req, res, next) => (req.body?.eventType === "plan" ? next() : requireEventCreation(req, res, next)),
  geocodedEventRateLimit,
  eventController.create
)
router.get("/", optional, eventController.findAll)

/**
 * @swagger
 * /api/events/{eventId}:
 *   get:
 *     summary: Get a visible event by ID
 *     security: [{}, { bearerAuth: [] }]
 *     tags: [Events]
 *     parameters:
 *       - in: path
 *         name: eventId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The event id
 *     responses:
 *       200:
 *         description: The event description by id
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Event'
 *       404:
 *         description: The event was not found
 *   put:
 *     summary: Partially update an owned event
 *     tags: [Events]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: eventId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               maxAttendees: { type: integer }
 *               zone: { type: string, nullable: true }
 *               imageUrl: { type: string, format: uri, nullable: true }
 *               whatsappGroupUrl: { type: string, format: uri, nullable: true, writeOnly: true }
 *             description: A subset of event fields. If changing location, supply one complete location variant from CreateEvent. Provided dates are validated against stored dates.
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             required: [event, image]
 *             properties:
 *               event:
 *                 type: string
 *                 description: JSON-encoded update fields. Use {} to replace only the cover.
 *               image:
 *                 type: string
 *                 format: binary
 *                 description: JPEG, PNG, or WebP cover up to 5 MB
 *     responses:
 *       200:
 *         description: The updated event
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Event'
 *       403:
 *         description: The requester does not own this public event
 *       404:
 *         description: Event not found
 *       409:
 *         $ref: '#/components/responses/PlanConflict'
 *       422:
 *         description: Invalid event data
 *   delete:
 *     summary: Delete an owned event
 *     tags: [Events]
 *     parameters:
 *       - in: path
 *         name: eventId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The event id
 *     responses:
 *       204:
 *         description: The event was deleted
 *       404:
 *         description: The event was not found
 */
router.get("/:eventId", optional, eventController.findById)
router.put("/:eventId", authenticate, receiveEventCover, geocodedEventRateLimit, eventController.update)
router.delete("/:eventId", authenticate, eventController.delete)

/**
 * @swagger
 * /api/events/{eventId}/interest:
 *   post:
 *     summary: Add interest to an event
 *     tags: [Events]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: eventId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The event id
 *     responses:
 *       204:
 *         description: The interest was successfully added
 *       404:
 *         description: The event was not found
 *   delete:
 *     summary: Remove interest from an event
 *     tags: [Events]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: eventId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The event id
 *     responses:
 *       204:
 *         description: The interest was successfully removed
 *       404:
 *         description: The interest was not found
 *   get:
 *     summary: Get all interested users for an event
 *     tags: [Events]
 *     parameters:
 *       - in: path
 *         name: eventId
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *         description: The event id
 *     responses:
 *       200:
 *         description: Event with its InterestedUsers association
 *       404:
 *         description: The event was not found
 */
router.post("/:eventId/interest", authenticate, eventController.addInterest)
router.delete("/:eventId/interest", authenticate, eventController.removeInterest)
router.get("/:eventId/interest", authenticate, eventController.findInterestedUsers)

export default router

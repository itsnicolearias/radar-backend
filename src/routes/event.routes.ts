import { Router } from "express";
import eventController from "../controllers/event.controller";
import { eventIdSchema } from "../schemas/event.schema";
import { badRequest } from "../utils/errors";
import { authenticate } from "../middlewares/auth.middleware";

const router = Router();

router.param("eventId", (_req, _res, next, eventId) => {
  if (!eventIdSchema.safeParse(eventId).success) {
    return next(badRequest("eventId must be a UUID"));
  }
  return next();
});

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
 *     responses:
 *       201:
 *         description: The event was successfully created
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Event'
 *       422:
 *         description: Invalid event data
 *   get:
 *      summary: List visible events
 *      security:
 *        - {}
 *        - bearerAuth: []
 *      tags: [Events]
 *      parameters:
 *          - in: query
 *            name: page
 *            schema:
 *              type: integer
 *            description: The page number to return
 *          - in: query
 *            name: limit
 *            schema:
 *              type: integer
 *            description: The number of items to return
 *          - in: query
 *            name: all
 *            schema:
 *              type: boolean
 *            description: Whether to return all items
 *      responses:
 *          200:
 *              description: A list of api/events
 *              content:
 *                  application/json:
 *                      schema:
 *                          type: object
 *                          properties:
 *                              rows:
 *                                  type: array
 *                                  items:
 *                                      $ref: '#/components/schemas/Event'
 *                              count:
 *                                  type: integer
 *                                  example: 1
 *
 *
 */
router.post(
  "/",
  authenticate,
  eventController.create
);
router.get(
  "/",
  (req, res, next) => req.headers.authorization === undefined
    ? next()
    : authenticate(req, res, next),
  eventController.findAll
);

/**
 * @swagger
 * /api/events/{eventId}:
 *   get:
 *     summary: Get a visible event by ID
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
 *             description: Any subset of CreateEvent fields. Provided dates are validated against stored dates.
 *     responses:
 *       200:
 *         description: The updated event
 *       403:
 *         description: The requester does not own this public event
 *       404:
 *         description: Event not found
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
router.get("/:eventId", authenticate, eventController.findById);
router.put(
  "/:eventId",
  authenticate,
  eventController.update
);
router.delete("/:eventId", authenticate, eventController.delete);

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
router.post(
  "/:eventId/interest",
  authenticate,
  eventController.addInterest
);
router.delete(
  "/:eventId/interest",
  authenticate,
  eventController.removeInterest
);
router.get(
  "/:eventId/interest",
  authenticate,
  eventController.findInterestedUsers
);

export default router;

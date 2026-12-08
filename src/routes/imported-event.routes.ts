import { Router } from "express";
import { z } from "zod";
import { authenticate } from "../middlewares/auth.middleware";
import { requireEventModerator } from "../middlewares/event-moderator.middleware";
import {
  approveImportedEventSchema,
  editImportedEventSchema,
  importEventSchema,
  listEventDraftsSchema,
} from "../schemas/imported-event.schema";
import {
  approveImportedEvent,
  closeImportedEvent,
  editImportedEvent,
  importEvent,
  listEventDrafts,
} from "../services/imported-event.service";
import { badRequest } from "../utils/errors";

const router = Router();
router.use(authenticate, requireEventModerator);

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw badRequest(result.error.issues.map(({ path, message }) =>
      path.length ? `${path.join(".")}: ${message}` : message,
    ).join("; "));
  }
  return result.data;
}

router.param("eventId", (_req, _res, next, eventId: string) => {
  try {
    parse(z.string().uuid(), eventId);
    next();
  } catch (error) {
    next(error);
  }
});

router.post("/import", async (req, res, next) => {
  try {
    const result = await importEvent(parse(importEventSchema, req.body));
    res.status(result.created ? 201 : 200).json(result);
  } catch (error) {
    next(error);
  }
});

router.get("/drafts", async (req, res, next) => {
  try {
    const { page, limit } = parse(listEventDraftsSchema, req.query);
    res.json(await listEventDrafts(page, limit));
  } catch (error) {
    next(error);
  }
});

router.patch("/:eventId", async (req, res, next) => {
  try {
    res.json(await editImportedEvent(req.params.eventId, parse(editImportedEventSchema, req.body)));
  } catch (error) {
    next(error);
  }
});

router.post("/:eventId/approve", async (req, res, next) => {
  try {
    res.json(await approveImportedEvent(req.params.eventId, parse(approveImportedEventSchema, req.body)));
  } catch (error) {
    next(error);
  }
});

for (const [action, status] of [["reject", "rejected"], ["cancel", "cancelled"]] as const) {
  router.post(`/:eventId/${action}`, async (req, res, next) => {
    try {
      res.json(await closeImportedEvent(req.params.eventId, status));
    } catch (error) {
      next(error);
    }
  });
}

export default router;

/**
 * @swagger
 * /api/admin/events/import:
 *   post:
 *     summary: Import an event as a draft
 *     description: A retry with the same source name and external ID returns the existing event.
 *     tags: [Event moderation]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/EventImport'
 *     responses:
 *       201:
 *         description: Draft created
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EventImportResult'
 *       200:
 *         description: Event already imported
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EventImportResult'
 *       400: { description: Invalid import data }
 *       401: { description: Missing or invalid bearer token }
 *       403:
 *         $ref: '#/components/responses/EventModeratorRequired'
 *       503: { description: The institutional account has not been provisioned }
 * /api/admin/events/drafts:
 *   get:
 *     summary: List imported drafts and their possible duplicates
 *     tags: [Event moderation]
 *     parameters:
 *       - in: query
 *         name: page
 *         schema: { type: integer, minimum: 1, default: 1 }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 50, default: 20 }
 *     responses:
 *       200:
 *         description: Paginated drafts
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 count: { type: integer }
 *                 rows:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/EventModerationReview'
 *       400: { description: Invalid pagination }
 *       401: { description: Missing or invalid bearer token }
 *       403:
 *         $ref: '#/components/responses/EventModeratorRequired'
 * /api/admin/events/{eventId}:
 *   patch:
 *     summary: Edit an imported event
 *     description: Editing a published import returns it to draft for verification and approval.
 *     tags: [Event moderation]
 *     parameters:
 *       - $ref: '#/components/parameters/ImportedEventId'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/ImportedEventEdit'
 *     responses:
 *       200:
 *         description: Draft updated
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/EventModerationReview'
 *       400: { description: Invalid event ID or edit }
 *       401: { description: Missing or invalid bearer token }
 *       403:
 *         $ref: '#/components/responses/EventModeratorRequired'
 *       404: { description: Imported event not found }
 *       409: { description: The event cannot be edited in its current state }
 * /api/admin/events/{eventId}/approve:
 *   post:
 *     summary: Verify and publish a draft
 *     tags: [Event moderation]
 *     parameters:
 *       - $ref: '#/components/parameters/ImportedEventId'
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/EventApproval'
 *     responses:
 *       200:
 *         description: Event published
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Event'
 *       400: { description: Invalid approval or missing publication requirements }
 *       401: { description: Missing or invalid bearer token }
 *       403:
 *         $ref: '#/components/responses/EventModeratorRequired'
 *       404: { description: Imported event not found }
 *       409: { description: Possible duplicates require review or the event cannot be approved }
 * /api/admin/events/{eventId}/reject:
 *   post:
 *     summary: Reject a draft
 *     tags: [Event moderation]
 *     parameters:
 *       - $ref: '#/components/parameters/ImportedEventId'
 *     responses:
 *       200:
 *         description: Event rejected
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Event'
 *       401: { description: Missing or invalid bearer token }
 *       403:
 *         $ref: '#/components/responses/EventModeratorRequired'
 *       404: { description: Imported event not found }
 *       409: { description: The event is no longer a draft }
 * /api/admin/events/{eventId}/cancel:
 *   post:
 *     summary: Cancel a draft or published event
 *     tags: [Event moderation]
 *     parameters:
 *       - $ref: '#/components/parameters/ImportedEventId'
 *     responses:
 *       200:
 *         description: Event cancelled
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/Event'
 *       401: { description: Missing or invalid bearer token }
 *       403:
 *         $ref: '#/components/responses/EventModeratorRequired'
 *       404: { description: Imported event not found }
 *       409: { description: The event cannot be cancelled in its current state }
 */

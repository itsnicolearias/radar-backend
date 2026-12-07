import { Router } from "express"
import rateLimit from "express-rate-limit"
import { badRequest } from "../utils/errors"
import { authenticate, type AuthRequest } from "../middlewares/auth.middleware"
import { placeIdSchema, placeSearchSchema } from "../schemas/place.schema"
import { resolvePlace, searchPlaces } from "../services/geocoding/geocoding.service"

const router = Router()
router.use(
  authenticate,
  rateLimit({
    windowMs: 60_000,
    limit: 30,
    keyGenerator: (req: AuthRequest) => req.user!.userId,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { success: false, message: "Too many place lookups" },
  })
)

/**
 * @swagger
 * /api/places/search:
 *   get:
 *     summary: Search for event addresses
 *     tags: [Places]
 *     parameters:
 *       - { in: query, name: address, required: true, schema: { type: string, maxLength: 150 } }
 *       - { in: query, name: city, required: true, schema: { type: string, maxLength: 100 } }
 *       - { in: query, name: province, required: true, schema: { type: string, maxLength: 100 } }
 *     responses:
 *       200:
 *         description: Candidates for confirmation, or an empty list when a manual pin is needed.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 status: { type: string, enum: [confirmation_required, ambiguous, manual_required] }
 *                 results:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/GeocodedPlace'
 *       400: { description: Invalid search parameters }
 *       429: { description: Request limit exceeded }
 *       502: { description: Provider returned an invalid response }
 *       503: { description: Geocoding is unavailable }
 *       504: { description: Provider timed out }
 */
router.get("/search", async (req, res, next) => {
  try {
    const parsed = placeSearchSchema.safeParse(req.query)
    if (!parsed.success) {
      throw badRequest(parsed.error.issues.map(({ path, message }) => `${path.join(".")}: ${message}`).join(", "))
    }
    res.json(await searchPlaces(parsed.data))
  } catch (error) {
    next(error)
  }
})

/**
 * @swagger
 * /api/places/resolve:
 *   get:
 *     summary: Resolve a selected event address
 *     tags: [Places]
 *     parameters:
 *       - { in: query, name: placeId, required: true, schema: { type: string, maxLength: 512 } }
 *     responses:
 *       200:
 *         description: The current coordinates and geographic data for the selected reference.
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/GeocodedPlace'
 *       400: { description: Invalid place reference }
 *       404: { description: The place no longer resolves }
 *       429: { description: Request limit exceeded }
 *       502: { description: Provider returned an invalid response }
 *       503: { description: Geocoding is unavailable }
 *       504: { description: Provider timed out }
 */
router.get("/resolve", async (req, res, next) => {
  try {
    const parsed = placeIdSchema.safeParse(req.query.placeId)
    if (!parsed.success) throw badRequest("Invalid placeId")
    res.json(await resolvePlace(parsed.data))
  } catch (error) {
    next(error)
  }
})

export default router

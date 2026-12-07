import { Router } from "express"
import { badRequest } from "../utils/errors"
import { authenticate } from "../middlewares/auth.middleware"
import { placeRateLimit } from "../middlewares/place-rate-limit.middleware"
import { placeIdSchema, placeSearchSchema, reversePlaceSchema } from "../schemas/place.schema"
import { autocompletePlaces, resolvePlace, reversePlace, searchPlaces } from "../services/geocoding/geocoding.service"

const router = Router()
router.use(authenticate, placeRateLimit)

function searchQuery(query: unknown) {
  const parsed = placeSearchSchema.safeParse(query)
  if (!parsed.success) {
    throw badRequest(parsed.error.issues.map(({ path, message }) => `${path.join(".")}: ${message}`).join(", "))
  }
  return parsed.data
}

/**
 * @swagger
 * /api/places/search:
 *   get:
 *     summary: Search for event addresses and venues
 *     tags: [Places]
 *     parameters:
 *       - { in: query, name: address, required: true, schema: { type: string, maxLength: 150 } }
 *       - { in: query, name: city, required: true, schema: { type: string, maxLength: 100 } }
 *       - { in: query, name: province, required: true, schema: { type: string, maxLength: 100 } }
 *       - { in: query, name: countryCode, schema: { type: string, default: AR } }
 *       - { in: query, name: kind, schema: { type: string, enum: [address, venue] } }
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
    res.json(await searchPlaces(searchQuery(req.query)))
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

/**
 * @swagger
 * /api/places/autocomplete:
 *   get:
 *     summary: Suggest event addresses and venues
 *     tags: [Places]
 *     parameters:
 *       - { in: query, name: address, required: true, schema: { type: string, minLength: 3, maxLength: 150 } }
 *       - { in: query, name: city, required: true, schema: { type: string, maxLength: 100 } }
 *       - { in: query, name: province, required: true, schema: { type: string, maxLength: 100 } }
 *       - { in: query, name: countryCode, schema: { type: string, default: AR } }
 *       - { in: query, name: kind, schema: { type: string, enum: [address, venue] } }
 *     responses:
 *       200: { description: Candidates in the same format as place search }
 *       400: { description: Invalid autocomplete parameters }
 *       429: { description: Request limit exceeded }
 */
router.get("/autocomplete", async (req, res, next) => {
  try {
    const query = searchQuery(req.query)
    if (query.address.length < 3) throw badRequest("address must contain at least 3 characters")
    res.json(await autocompletePlaces(query))
  } catch (error) {
    next(error)
  }
})

/**
 * @swagger
 * /api/places/reverse:
 *   get:
 *     summary: Suggest an address for a manual pin
 *     tags: [Places]
 *     parameters:
 *       - { in: query, name: latitude, required: true, schema: { type: number, minimum: -90, maximum: 90 } }
 *       - { in: query, name: longitude, required: true, schema: { type: number, minimum: -180, maximum: 180 } }
 *     responses:
 *       200:
 *         description: The original pin plus an optional address suggestion.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 latitude: { type: number }
 *                 longitude: { type: number }
 *                 suggestion:
 *                   allOf:
 *                     - $ref: '#/components/schemas/GeocodedPlace'
 *                   nullable: true
 *       400: { description: Invalid coordinates }
 *       429: { description: Request limit exceeded }
 */
router.get("/reverse", async (req, res, next) => {
  try {
    const parsed = reversePlaceSchema.safeParse(req.query)
    if (!parsed.success) throw badRequest("Invalid coordinates")
    res.json(await reversePlace(parsed.data))
  } catch (error) {
    next(error)
  }
})

export default router

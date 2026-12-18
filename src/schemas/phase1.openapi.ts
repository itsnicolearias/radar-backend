/**
 * @swagger
 * components:
 *   schemas:
 *     RadarUser:
 *       type: object
 *       properties:
 *         userId: { type: string, format: uuid }
 *         displayName: { type: string, nullable: true }
 *         rank: { type: integer, minimum: 1 }
 *         username: { type: string }
 *         distanceBand:
 *           type: object
 *           properties:
 *             min: { type: integer, minimum: 0 }
 *             max: { type: integer, minimum: 50 }
 *         sector: { type: string, nullable: true, enum: [N, NE, E, SE, S, SW, W, NW, null] }
 *   parameters:
 *     ActivityId:
 *       in: path
 *       name: eventId
 *       required: true
 *       schema: { type: string, format: uuid }
 *   responses:
 *     PlanConflict:
 *       description: Revalidate the activity on PLAN_FULL, PLAN_CLOSED, ACTIVE_PLAN_LIMIT or CAPACITY_BELOW_CONFIRMED
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/Error' }
 *     Participation:
 *       description: Current plan
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/Event' }
 *           example: { eventId: 10000000-0000-4000-8000-000000000001, eventType: plan, maxAttendees: 2, participantCount: 2, spotsLeft: 0, availability: full, hasWhatsAppGroup: true, myParticipation: joined }
 * /api/events/{eventId}/join:
 *   parameters:
 *     - $ref: '#/components/parameters/ActivityId'
 *   post:
 *     summary: Confirm my place, idempotently
 *     responses:
 *       200: { $ref: '#/components/responses/Participation' }
 *       401: { description: Session required }
 *       404: { description: Plan unavailable }
 *       409: { $ref: '#/components/responses/PlanConflict' }
 *   delete:
 *     summary: Leave the plan
 *     responses:
 *       200: { $ref: '#/components/responses/Participation' }
 *       403: { description: Organizer must cancel }
 *       409: { $ref: '#/components/responses/PlanConflict' }
 * /api/events/{eventId}/cancel:
 *   parameters:
 *     - $ref: '#/components/parameters/ActivityId'
 *   post:
 *     summary: Cancel my plan and notify members
 *     responses:
 *       200: { description: Cancelled }
 *       403: { description: Organizer required }
 *       409: { $ref: '#/components/responses/PlanConflict' }
 * /api/events/{eventId}/participants:
 *   parameters:
 *     - $ref: '#/components/parameters/ActivityId'
 *   get:
 *     summary: List confirmed members
 *     responses:
 *       200:
 *         description: Public aliases and photos
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 *                 properties:
 *                   displayName: { type: string, nullable: true }
 *                   photoUrl: { type: string, nullable: true }
 *       403: { description: Membership required }
 * /api/events/{eventId}/whatsapp:
 *   parameters:
 *     - $ref: '#/components/parameters/ActivityId'
 *   get:
 *     summary: Fetch an invitation after explicit confirmation
 *     responses:
 *       200:
 *         description: Restricted invitation
 *         headers:
 *           Cache-Control:
 *             schema: { type: string, enum: [no-store] }
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 url: { type: string, format: uri }
 *       403: { description: Membership required }
 *       404: { description: No group or unavailable plan }
 *       409: { $ref: '#/components/responses/PlanConflict' }
 * /api/events/{eventId}/report:
 *   parameters:
 *     - $ref: '#/components/parameters/ActivityId'
 *   post:
 *     summary: Report a visible activity
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [reason]
 *             properties:
 *               reason: { type: string, minLength: 1, maxLength: 500 }
 *     responses:
 *       204: { description: Report queued }
 *       429: { description: Five reports per hour }
 * /api/events/reports:
 *   get:
 *     summary: List pending reports for moderators
 *     responses:
 *       200: { description: Up to 100 reports }
 * /api/events/reports/{reportId}:
 *   patch:
 *     summary: Mark a report as reviewed
 *     parameters:
 *       - { name: reportId, required: true, in: path, schema: { type: string, format: uuid } }
 *     responses:
 *       200: { description: Reviewed }
 * /api/users/location:
 *   delete:
 *     deprecated: true
 *     summary: Legacy session cleanup. Leaves account visibility and location unchanged.
 *     responses:
 *       204: { description: No change to the account }
 * /api/users/onboarding/complete:
 *   patch:
 *     summary: Finish onboarding with or without location
 *     responses:
 *       200: { description: Saved onboardingCompletedAt and visibility }
 *       422: { description: Missing display name }
 * /api/auth/logout:
 *   post:
 *     summary: Disconnect this session's sockets. Discard the bearer token on the client. Radar visibility persists.
 *     responses:
 *       204: { description: Session disconnected }
 * /api/auth/forgot-password:
 *   post:
 *     security: []
 *     summary: Request a password reset
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [email]
 *             properties:
 *               email: { type: string, format: email }
 *     responses:
 *       200: { description: Same response for registered and unknown addresses }
 *       429: { description: Request limit exceeded }
 * /api/auth/reset-password:
 *   post:
 *     security: []
 *     summary: Redeem a single-use reset link within 30 minutes
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token, newPassword]
 *             properties:
 *               token: { type: string, writeOnly: true }
 *               newPassword: { type: string, minLength: 6, writeOnly: true }
 *     responses:
 *       200: { description: Password changed and old sessions invalidated }
 *       400: { description: RESET_INVALID }
 *       422: { description: Invalid input }
 *       429: { description: Request limit exceeded }
 */

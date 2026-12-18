import { z } from 'zod';
import { geoQuerySchema } from './geo.schema';

/**
 * @swagger
 * components:
 *   schemas:
 *     Signal:
 *       type: object
 *       properties:
 *         signalId: { type: string, format: uuid }
 *         senderId: { type: string, format: uuid }
 *         viewCount: { type: integer, minimum: 0, description: Only returned to the signal author }
 *         note: { type: string, nullable: true }
 *         createdAt: { type: string, format: date-time }
 *         expiresAt: { type: string, format: date-time, description: Exactly 24 hours after creation }
 *         rank: { type: integer, minimum: 1, description: Same rank as the sender in nearby results }
 *         sector: { $ref: '#/components/schemas/RadarUser/properties/sector' }
 *         distanceBand: { $ref: '#/components/schemas/RadarUser/properties/distanceBand' }
 *         Sender:
 *           type: object
 *           properties:
 *             userId: { type: string, format: uuid }
 *             displayName: { type: string, nullable: true }
 */
export const sendSignalSchema = z.object({

    note: z.string().max(255).optional(),

});

export const openSignalSchema = z.object({
  openingId: z.uuid(),
  position: geoQuerySchema.optional(),
});

export const signalIdSchema = z.uuid();

export type OpenSignalInput = z.infer<typeof openSignalSchema>;

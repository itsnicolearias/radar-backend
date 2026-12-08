import { z } from 'zod';

/**
 * @swagger
 * components:
 *   schemas:
 *     Signal:
 *       type: object
 *       properties:
 *         signalId: { type: string, format: uuid }
 *         senderId: { type: string, format: uuid }
 *         note: { type: string, nullable: true }
 *         createdAt: { type: string, format: date-time }
 *         Sender:
 *           type: object
 *           properties:
 *             userId: { type: string, format: uuid }
 *             displayName: { type: string, nullable: true }
 */
export const sendSignalSchema = z.object({

    note: z.string().optional(),

});

import { Response, NextFunction } from 'express';
import SignalService from '../services/signal.service';
import { AuthRequest } from '../middlewares/auth.middleware';
import { openSignalSchema, signalIdSchema } from '../schemas/signal.schema';
import { validationError } from '../utils/errors';

class SignalController {
  async sendSignal(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const { note } = req.body;

      const signal = await SignalService.createSignal(req.user!.userId, note,req.user!.sessionId);

      res.status(201).json(signal);
    } catch (error) {
      next(error);
    }
  }

  async getSignalById(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const signalId = parseSignalId(req.params.id);
      const signal = await SignalService.getSignalById(signalId, req.user!.userId,req.user!.sessionId);

      res.status(200).json(signal);
    } catch (error) {
      next(error);
    }
  }

  async registerView(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const signalId = parseSignalId(req.params.id);
      const opening = openSignalSchema.safeParse(req.body);
      if (!opening.success) throw validationError('Invalid signal opening');
      await SignalService.registerSignalView(signalId, req.user!.userId, opening.data,req.user!.sessionId);
      res.json({ success: true });
    } catch (error) {
      next(error);
    }
  }

}

function parseSignalId(value: string) {
  const parsed = signalIdSchema.safeParse(value);
  if (!parsed.success) throw validationError('Invalid signal ID');
  return parsed.data;
}

export default new SignalController();

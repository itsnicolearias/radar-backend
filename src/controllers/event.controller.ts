import type { NextFunction, Response } from "express";
import eventService from "../services/event.service";
import type { ZodType } from "zod";
import { createEventSchema, eventListSchema, updateEventSchema } from "../schemas/event.schema";
import { badRequest, unauthorized, validationError } from "../utils/errors";
import type { AuthRequest } from "../middlewares/auth.middleware";

function parseBody<T>(schema: ZodType<T>, body: unknown): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw validationError(parsed.error.issues.map(({ path, message }) =>
      `${path.join(".")}: ${message}`
    ).join(", "));
  }
  return parsed.data;
}

function authenticatedUserId(req: AuthRequest) {
  if (!req.user) {
    throw unauthorized();
  }
  return req.user.userId;
}

class EventController {
  async create(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const event = await eventService.create(
        parseBody(createEventSchema, req.body),
        authenticatedUserId(req),
        req.file,
      );
      res.status(201).json(event);
    } catch (error) {
      next(error);
    }
  }

  async findAll(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const parsed = eventListSchema.safeParse(req.query);
      if (!parsed.success) {
        throw badRequest(parsed.error.issues.map(({ path, message }) =>
          path.length ? `${path.join(".")}: ${message}` : message
        ).join(", "));
      }
      const events = await eventService.findAll(parsed.data, req.user?.userId);
      res.json(events);
    } catch (error) {
      next(error);
    }
  }

  async findById(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const event = await eventService.findById(req.params.eventId, authenticatedUserId(req));
      res.json(event);
    } catch (error) {
      next(error);
    }
  }

  async update(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const event = await eventService.update(
        req.params.eventId,
        parseBody(updateEventSchema, req.body),
        authenticatedUserId(req),
        req.file,
      );
      res.json(event);
    } catch (error) {
      next(error);
    }
  }

  async delete(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      await eventService.delete(req.params.eventId, authenticatedUserId(req));
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  }

  async addInterest(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      await eventService.addInterest(req.params.eventId, authenticatedUserId(req));
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  }

  async removeInterest(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      await eventService.removeInterest(req.params.eventId, authenticatedUserId(req));
      res.status(204).send();
    } catch (error) {
      next(error);
    }
  }

  async findInterestedUsers(req: AuthRequest, res: Response, next: NextFunction) {
    try {
      const event = await eventService.findInterestedUsers(req.params.eventId, authenticatedUserId(req));
      res.json(event);
    } catch (error) {
      next(error);
    }
  }
}

export default new EventController();

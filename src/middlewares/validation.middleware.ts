/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Request, Response, NextFunction } from "express"
import type { ZodSchema } from "zod"
import { validationError } from "../utils/errors"

export const validate = (schema: ZodSchema) => {
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (req.method === 'GET') {
        schema.parse(req.query);
      } else {
        req.body = schema.parse(req.body);
      }
      next();
    } catch (error: any) {
      const errors = error.issues?.map((err: any) => ({
        field: err.path.join("."),
        message: err.message,
      }))

      next(validationError(JSON.stringify(errors)))
    }
  }
}

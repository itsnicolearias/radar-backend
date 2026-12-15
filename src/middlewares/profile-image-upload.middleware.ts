import type { Request, Response, NextFunction } from "express"
import multer from "multer"
import Boom from "@hapi/boom"
import { MAX_PROFILE_IMAGE_SIZE, validateProfileImage } from "../services/image-storage/image-validation"

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PROFILE_IMAGE_SIZE, files: 1, fields: 1 },
  fileFilter: (_req, file, callback) => {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
      callback(Boom.badRequest("Only JPEG, PNG, and WebP files are allowed."))
      return
    }
    callback(null, true)
  },
})

function receiveImage(req: Request, res: Response, next: NextFunction, subject: string) {
  upload.single("image")(req, res, (error: unknown) => {
    if (error) {
      if (error instanceof multer.MulterError) {
        return next(error.code === "LIMIT_FILE_SIZE"
          ? Boom.entityTooLarge(`${subject} images must not exceed 5 MB.`)
          : Boom.badRequest("Invalid image upload."))
      }
      return next(error)
    }

    if (!req.file) {
      return next(Boom.badRequest("An image file is required in the 'image' field."))
    }

    try {
      validateProfileImage(req.file.buffer, req.file.mimetype)
      next()
    } catch (validationError) {
      next(validationError)
    }
  })
}

export const receiveProfileImage = (req: Request, res: Response, next: NextFunction) =>
  receiveImage(req, res, next, "Profile")

export function receiveEventCover(req: Request, res: Response, next: NextFunction) {
  if (!req.is("multipart/form-data")) return next()
  return receiveImage(req, res, (error?: unknown) => {
    if (error) return next(error)
    try {
      if (typeof req.body.event !== "string") throw new Error()
      req.body = JSON.parse(req.body.event)
    } catch {
      return next(Boom.badRequest("The 'event' field must contain JSON."))
    }
    return next()
  }, "Event cover")
}

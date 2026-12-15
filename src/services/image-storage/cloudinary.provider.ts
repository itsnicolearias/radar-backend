import Boom from "@hapi/boom"
import { v2 as cloudinary } from "cloudinary"
import { randomUUID } from "crypto"
import { config } from "../../config/config"

export const CLOUDINARY_PROFILE_FOLDER = "radar/profile-images"
const eventCoverFolder = "radar/event-covers"

export interface StoredCloudinaryImage {
  secureUrl: string
  publicId: string
}

const configureCloudinary = () => {
  const { cloudinaryCloudName, cloudinaryApiKey, cloudinaryApiSecret } = config
  if (!cloudinaryCloudName || !cloudinaryApiKey || !cloudinaryApiSecret) {
    throw Boom.failedDependency("Cloudinary credentials are not configured.")
  }

  cloudinary.config({
    cloud_name: cloudinaryCloudName,
    api_key: cloudinaryApiKey,
    api_secret: cloudinaryApiSecret,
    secure: true,
  })
}

const upload = async (
  buffer: Buffer,
  mimeType: string,
  folder: string,
  prefix: string,
): Promise<StoredCloudinaryImage> => {
  configureCloudinary()
  const dataUri = `data:${mimeType};base64,${buffer.toString("base64")}`

  try {
    const result = await cloudinary.uploader.upload(dataUri, {
      folder,
      public_id: `${prefix}${randomUUID()}`,
      overwrite: false,
      resource_type: "image",
      allowed_formats: ["jpg", "png", "webp"],
    })

    return { secureUrl: result.secure_url, publicId: result.public_id }
  } catch {
    throw Boom.badGateway("Cloudinary image upload failed.")
  }
}

const remove = async (publicId: string, expectedPrefix: string): Promise<void> => {
  if (!publicId.startsWith(expectedPrefix)) {
    throw Boom.forbidden("The image does not belong to this user.")
  }

  configureCloudinary()
  try {
    const result = await cloudinary.uploader.destroy(publicId, { resource_type: "image" })
    if (result.result !== "ok" && result.result !== "not found") {
      throw new Error(`Unexpected Cloudinary deletion result: ${result.result}`)
    }
  } catch {
    throw Boom.badGateway("Cloudinary image deletion failed.")
  }
}

export const uploadImageToCloudinary = (buffer: Buffer, mimeType: string, userId: string) =>
  upload(buffer, mimeType, CLOUDINARY_PROFILE_FOLDER, `profile-${userId}-`)
export const deleteCloudinaryImage = (publicId: string, userId: string) =>
  remove(publicId, `${CLOUDINARY_PROFILE_FOLDER}/profile-${userId}-`)

export const uploadEventCover = (file: Express.Multer.File, eventId: string) =>
  upload(file.buffer, file.mimetype, eventCoverFolder, `event-${eventId}-`)
export const deleteEventCover = (publicId: string, eventId: string) =>
  remove(publicId, `${eventCoverFolder}/event-${eventId}-`)

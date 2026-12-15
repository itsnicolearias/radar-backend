import { randomUUID } from "node:crypto"
import { Op, type Transaction, UniqueConstraintError } from "sequelize"
import { unauthorized, conflict, forbidden, notFound, validationError } from "../utils/errors"
import type { CreateEventInput, EventAttributes, UpdateEventInput } from "../interfaces/event.interface"
import type { EventListQuery } from "../schemas/event.schema"
import type { GeoQueryInput } from "../schemas/geo.schema"
import { prepareEventLocation } from "./event-location.service"
import { assertSearchRadius } from "./subscription-radius.service"
import { Event, EventInterest, User, sequelize } from "../models"
import { deleteEventCover, uploadEventCover } from "./image-storage/cloudinary.provider"
import logger from "../utils/logger"

import { agendaQuery, projection, serializeActivity } from "./agenda"
import { invalidateEvents } from "../config/realtime"
import { addMember, changeParticipation, checkCreation, ensureOpen, members, setInvitation } from "./plan.service"

const publicUserAttributes = ["userId", "displayName"]
const interestedUsers = {
  association: "InterestedUsers",
  attributes: publicUserAttributes,
  through: { attributes: [] },
}
const published = { publicationStatus: "published" as const }

function visibleEvents(userId?: string) {
  return {
    ...published,
    ...(userId ? { [Op.or]: [{ isPublic: true }, { userId }] } : { isPublic: true }),
  }
}

function assertVisible(event: Event | null, userId: string): asserts event is Event {
  if (!event || event.publicationStatus !== "published" || (!event.isPublic && event.userId !== userId)) {
    throw notFound("Event not found")
  }
}

function assertOwned(event: Event | null, userId: string): asserts event is Event {
  assertVisible(event, userId)
  if (event.sourceType !== "user") throw notFound("Event not found")
  if (event.userId !== userId) throw forbidden("You are not authorized to update this event")
}

function checkFields(plan: boolean, data: UpdateEventInput) {
  if (!plan && data.whatsappGroupUrl !== undefined) throw validationError("Invitations require a plan")
  if (plan && data.maxAttendees !== undefined && data.maxAttendees < 2) throw validationError("Minimum capacity is two")
  for (const [key, value] of Object.entries(data)) {
    if (key !== "whatsappGroupUrl" && /chat\.whatsapp\.com/i.test(JSON.stringify(value))) {
      throw validationError("Use the private invitation field")
    }
  }
}

async function discardCover(eventId: string, publicId?: string | null) {
  if (!publicId) return
  try {
    await deleteEventCover(publicId, eventId)
  } catch (error) {
    logger.error("Failed to clean up an event cover", { eventId, error })
  }
}

async function withUploadedCover<T>(
  eventId: string,
  file: Express.Multer.File | undefined,
  save: (_fields: Partial<EventAttributes>) => Promise<T>
) {
  if (!file) return save({})
  const cover = await uploadEventCover(file, eventId)
  try {
    return await save({ imageUrl: cover.secureUrl, coverCloudinaryPublicId: cover.publicId })
  } catch (error) {
    await discardCover(eventId, cover.publicId)
    throw error
  }
}

class EventService {
  async getNearbyEvents(geo: GeoQueryInput, userId: string) {
    return Event.findAll(agendaQuery({ geo }, userId, true))
  }

  async create(eventData: CreateEventInput, userId: string, cover?: Express.Multer.File) {
    if (eventData.endDate <= eventData.startDate) {
      throw validationError("endDate must be after startDate")
    }
    if (eventData.endDate.getTime() <= Date.now()) {
      throw validationError("endDate must be in the future")
    }

    const { locationChange, whatsappGroupUrl, ...fields } = eventData
    const plan = fields.eventType === "plan"
    checkFields(plan, eventData)
    if (plan && fields.maxAttendees === undefined) throw validationError("Capacity is required")
    const location = await prepareEventLocation(locationChange)
    const eventId = randomUUID()
    return withUploadedCover(eventId, cover, (image) =>
      sequelize.transaction(async (transaction) => {
        await checkCreation(userId, plan, transaction)
        const event = await Event.create(
          { ...fields, ...location, ...image, eventId, userId, isPublic: fields.isPublic ?? true },
          { transaction }
        )
        if (plan) {
          await addMember(event.eventId, userId, transaction)
          await setInvitation(event.eventId, whatsappGroupUrl, transaction)
        }
        transaction.afterCommit(invalidateEvents)
        return this.findById(event.eventId, userId, transaction)
      })
    )
  }

  async findAll(query: EventListQuery, userId?: string) {
    const { page = 1, all, geo, scope } = query
    if (!userId && scope && scope !== "public") throw unauthorized()
    if (geo) await assertSearchRadius(geo.radius, userId)
    const options = agendaQuery(query, userId)
    const limit = userId ? (query.limit ?? 10) : all === "true" ? 50 : Math.min(query.limit ?? 10, 50)
    const pagination = { limit, offset: (page - 1) * limit }
    if (all === "true") {
      const events = await Event.findAll({ ...options, ...(!userId && pagination) })
      return events.map((event) => serializeActivity(event, userId))
    }
    const { count, rows } = await Event.findAndCountAll({ ...options, ...pagination })
    return { count, rows: rows.map((event) => serializeActivity(event, userId)) }
  }

  async findById(eventId: string, userId?: string, transaction?: Transaction) {
    const event = await Event.findOne({
      ...projection(userId),
      where: { eventId, ...visibleEvents(userId) },
      transaction,
    })
    if (!event) throw notFound("Event not found")
    return serializeActivity(event, userId)
  }

  participation(eventId: string, userId: string, join: boolean) {
    return sequelize.transaction(async (transaction) => {
      await changeParticipation(eventId, userId, join, transaction)
      return this.findById(eventId, userId, transaction)
    })
  }

  async update(eventId: string, eventData: UpdateEventInput, userId: string, cover?: Express.Multer.File) {
    const { locationChange, whatsappGroupUrl, eventType, ...fields } = eventData
    // Authorize before provider calls, then verify ownership again under the row lock.
    if (cover || locationChange?.locationSource === "geocoded") {
      assertOwned(await Event.findByPk(eventId), userId)
    }
    const location = locationChange && (await prepareEventLocation(locationChange))

    let previousCover: string | null | undefined
    const updated = await withUploadedCover(eventId, cover, (image) =>
      sequelize.transaction(async (transaction) => {
        const events = cover || fields.imageUrl !== undefined ? Event.unscoped() : Event
        const event = await events.findByPk(eventId, { transaction, lock: transaction.LOCK.UPDATE })
        assertOwned(event, userId)
        if (eventType && eventType !== event.eventType) throw validationError("Activity type cannot change")
        if (event.eventType === "plan") {
          ensureOpen(event)
          const { total } = await members(eventId, userId, transaction)
          if (fields.maxAttendees !== undefined && fields.maxAttendees < total) {
            throw conflict("Capacity below confirmed participants", "CAPACITY_BELOW_CONFIRMED")
          }
          if (fields.isPublic === false && total > 1)
            throw conflict("Cancel a plan with participants before withdrawing it")
        }
        checkFields(event.eventType === "plan", eventData)
        await setInvitation(eventId, whatsappGroupUrl, transaction)
        transaction.afterCommit(invalidateEvents)

        if (eventData.startDate !== undefined || eventData.endDate !== undefined) {
          const startDate = eventData.startDate ?? event.startDate
          const endDate = eventData.endDate ?? event.endDate
          if (!startDate || !endDate || endDate <= startDate) {
            throw validationError("endDate must be after startDate")
          }
        }

        if (cover || (fields.imageUrl !== undefined && fields.imageUrl !== event.imageUrl)) {
          previousCover = event.coverCloudinaryPublicId
          if (!cover) image.coverCloudinaryPublicId = null
        }
        if (location?.locationSource === null && event.locationSource !== null) {
          if (
            location.location !== event.location ||
            location.latitude !== event.latitude ||
            location.longitude !== event.longitude
          ) {
            throw validationError("Confirm the new event location with an explicit locationSource")
          }
          await event.update({ ...fields, ...image }, { transaction })
        } else {
          if (
            location?.locationSource === "manual" &&
            locationChange?.locationSource === "manual" &&
            locationChange.countryCode === undefined &&
            locationChange.latitude.toFixed(7) === event.latitude?.toFixed(7) &&
            locationChange.longitude.toFixed(7) === event.longitude?.toFixed(7) &&
            location.city === event.city &&
            location.province === event.province
          ) {
            location.countryCode = event.countryCode
          }
          await event.update({ ...fields, ...location, ...image }, { transaction })
        }
        return this.findById(eventId, userId, transaction)
      })
    )
    await discardCover(eventId, previousCover)
    return updated
  }

  async delete(eventId: string, userId: string) {
    const publicId = await sequelize.transaction(async (transaction) => {
      const event = await Event.unscoped().findByPk(eventId, { transaction, lock: transaction.LOCK.UPDATE })
      assertVisible(event, userId)
      if (event.sourceType !== "user") throw notFound("Event not found")
      if (event.userId !== userId) {
        throw forbidden("You are not authorized to delete this event")
      }
      if (event.eventType === "plan") throw forbidden("Cancel plans instead")
      transaction.afterCommit(invalidateEvents)
      await event.destroy({ transaction })
      return event.coverCloudinaryPublicId
    })
    await discardCover(eventId, publicId)
  }

  async addInterest(eventId: string, userId: string) {
    try {
      await sequelize.transaction(async (transaction) => {
        const event = await Event.findByPk(eventId, { transaction, lock: transaction.LOCK.UPDATE })
        assertVisible(event, userId)
        if (event.eventType === "plan") throw forbidden("Use join for plans")
        if (!(await User.scope("personal").findByPk(userId, { attributes: ["userId"], transaction }))) {
          throw notFound("User not found")
        }
        transaction.afterCommit(invalidateEvents)
        await EventInterest.create({ eventId, userId }, { transaction })
      })
    } catch (error) {
      if (error instanceof UniqueConstraintError) {
        throw conflict("Interest already exists")
      }
      throw error
    }
  }

  async removeInterest(eventId: string, userId: string) {
    await sequelize.transaction(async (transaction) => {
      const event = await Event.findByPk(eventId, { transaction, lock: transaction.LOCK.UPDATE })
      if (!event || event.sourceType === "user") assertVisible(event, userId)
      if (event.eventType === "plan") throw forbidden("Use join for plans")
      transaction.afterCommit(invalidateEvents)
      const removed = await EventInterest.destroy({ where: { eventId, userId }, transaction })
      if (!removed) {
        throw notFound("Interest not found")
      }
    })
  }

  async findInterestedUsers(eventId: string, userId: string) {
    const event = await Event.findOne({
      ...projection(userId),
      where: { eventId, eventType: "event", ...visibleEvents(userId) },
      include: [interestedUsers],
    })
    if (!event) {
      throw notFound("Event not found")
    }
    return event
  }
}

export default new EventService()

import { randomUUID } from "node:crypto";
import { Op, type FindAttributeOptions, type FindOptions, type Transaction, UniqueConstraintError } from "sequelize";
import { conflict, forbidden, notFound, validationError } from "../utils/errors";
import type { CreateEventInput, EventAttributes, UpdateEventInput } from "../interfaces/event.interface";
import type { EventListQuery } from "../schemas/event.schema";
import type { GeoQueryInput } from "../schemas/geo.schema";
import { prepareEventLocation } from "./event-location.service";
import { deleteEventCover, uploadEventCover } from "./image-storage/cloudinary.provider";
import logger from "../utils/logger";
import { assertSearchRadius } from "./subscription-radius.service";
import { Event, EventInterest, User, sequelize } from "../models";

const publicUserAttributes = ["userId", "displayName"];
const interestedUsers = {
  association: "InterestedUsers",
  attributes: publicUserAttributes,
  through: { attributes: [] },
};
const eventAssociations = [
  { association: "Organizer", attributes: publicUserAttributes },
  interestedUsers,
];

const published = { publicationStatus: "published" as const };

function visibleEvents(userId?: string) {
  return {
    ...published,
    ...(userId ? { [Op.or]: [{ isPublic: true }, { userId }] } : { isPublic: true }),
  };
}

function publicEventData(event: Event) {
  const data = event.toJSON();
  delete (data as Partial<EventAttributes>).coverCloudinaryPublicId;
  return event.sourceType === "user" ? data : { ...data, Organizer: null };
}

function assertVisible(event: Event | null, userId: string): asserts event is Event {
  if (!event || event.publicationStatus !== "published" || (!event.isPublic && event.userId !== userId)) {
    throw notFound("Event not found");
  }
}

function assertOwned(event: Event | null, userId: string): asserts event is Event {
  assertVisible(event, userId);
  if (event.sourceType !== "user") throw notFound("Event not found");
  if (event.userId !== userId) throw forbidden("You are not authorized to update this event");
}

async function discardCover(eventId: string, publicId?: string | null) {
  if (!publicId) return;
  try {
    await deleteEventCover(publicId, eventId);
  } catch (error) {
    logger.error("Failed to clean up an event cover", { eventId, error });
  }
}

async function withUploadedCover<T>(
  eventId: string, file: Express.Multer.File | undefined, save: (_fields: Partial<EventAttributes>) => Promise<T>,
) {
  if (!file) return save({});
  const cover = await uploadEventCover(file, eventId);
  try {
    return await save({ imageUrl: cover.secureUrl, coverCloudinaryPublicId: cover.publicId });
  } catch (error) {
    await discardCover(eventId, cover.publicId);
    throw error;
  }
}

const RADAR_EVENT_LOOKAHEAD_MS = 24 * 60 * 60 * 1000;

function eventWindow(now: Date, latestStart?: Date): FindOptions<EventAttributes>["where"] {
  return {
    endDate: { [Op.gt]: now },
    ...(latestStart && { startDate: { [Op.lte]: latestStart } }),
  };
}

function geographicEventQuery({ latitude, longitude, radius }: GeoQueryInput) {
  const origin = sequelize.cast(sequelize.fn("ST_MakePoint", longitude, latitude), "geography");
  // Guard the geography cast itself so that legacy coordinates cannot be normalized by PostGIS.
  const position = sequelize.literal(`
    CASE WHEN "Event"."latitude" BETWEEN -90 AND 90 AND "Event"."longitude" BETWEEN -180 AND 180
      THEN ST_MakePoint("Event"."longitude", "Event"."latitude")::geography
    END
  `);
  const distance = sequelize.fn("ST_Distance", origin, position);
  const attributes: FindAttributeOptions = { include: [[distance, "distance"]] };
  return {
    attributes,
    where: sequelize.where(sequelize.fn("ST_DWithin", origin, position, radius), true),
  };
}

class EventService {
  async getNearbyEvents(geo: GeoQueryInput, userId: string) {
    const now = new Date(Date.now());
    const geographic = geographicEventQuery(geo);
    return Event.findAll({
      attributes: geographic.attributes,
      where: {
        ...visibleEvents(userId),
        ...eventWindow(now, new Date(now.getTime() + RADAR_EVENT_LOOKAHEAD_MS)),
        [Op.and]: [
          geographic.where,
          sequelize.literal(`(
            "Event"."schedule_type" IS NULL OR "Event"."schedule_type" = 'continuous' OR
            ("Event"."schedule_type" IN ('daily', 'specific') AND EXISTS (
              SELECT 1 FROM jsonb_array_elements(coalesce("Event"."schedule"->'sessions', '[]'::jsonb)) AS session
              WHERE (session->>'endsAt')::timestamptz > ${sequelize.escape(now)}
                AND (session->>'startsAt')::timestamptz <= ${sequelize.escape(new Date(now.getTime() + RADAR_EVENT_LOOKAHEAD_MS))}
            ))
          )`),
        ],
      },
      order: [[sequelize.col("distance"), "ASC"], ["eventId", "ASC"]],
      limit: 50,
    });
  }

  async create(eventData: CreateEventInput, userId: string, cover?: Express.Multer.File) {
    if (eventData.endDate <= eventData.startDate) {
      throw validationError("endDate must be after startDate");
    }
    if (eventData.endDate.getTime() <= Date.now()) {
      throw validationError("endDate must be in the future");
    }

    const { locationChange, ...fields } = eventData;
    const location = await prepareEventLocation(locationChange);
    const eventId = randomUUID();
    const event = await withUploadedCover(eventId, cover, (image) =>
      Event.create({ ...fields, ...location, ...image, eventId, userId, isPublic: fields.isPublic ?? true }),
    );
    return publicEventData(event);
  }

  async findAll({ page = 1, limit = 10, all, category, geo }: EventListQuery, userId?: string) {
    const now = new Date(Date.now());
    const geographic = geo && geographicEventQuery(geo);
    if (geo) {
      await assertSearchRadius(geo.radius, userId);
    }
    const options: FindOptions<EventAttributes> = {
      attributes: geographic?.attributes,
      where: {
        ...visibleEvents(userId),
        ...eventWindow(now),
        ...(category !== undefined && { category }),
        ...(geographic && { [Op.and]: geographic.where }),
      },
      include: eventAssociations,
      order: geographic
        ? [[sequelize.col("distance"), "ASC"], ["eventId", "ASC"]]
        : [["eventId", "ASC"]],
    };

    if (all === "true") {
      return (await Event.findAll(options)).map(publicEventData);
    }

    const { count, rows } = await Event.findAndCountAll({
      ...options,
      distinct: true,
      offset: (page - 1) * limit,
      limit,
    });
    return { count, rows: rows.map(publicEventData) };
  }

  async findById(eventId: string, userId: string, transaction?: Transaction) {
    const event = await Event.findOne({
      where: { eventId, ...visibleEvents(userId) },
      include: eventAssociations,
      transaction,
    });
    if (!event) {
      throw notFound("Event not found");
    }
    return publicEventData(event);
  }

  async update(eventId: string, eventData: UpdateEventInput, userId: string, cover?: Express.Multer.File) {
    const { locationChange, ...fields } = eventData;
    // Authorize before provider calls, then verify ownership again under the row lock.
    if (cover || locationChange?.locationSource === "geocoded") {
      assertOwned(await Event.findByPk(eventId), userId);
    }
    const location = locationChange && await prepareEventLocation(locationChange);

    let previousCover: string | null | undefined;
    const updated = await withUploadedCover(eventId, cover, (image) => sequelize.transaction(async (transaction) => {
      const events = cover ? Event.unscoped() : Event;
      const event = await events.findByPk(eventId, { transaction, lock: transaction.LOCK.UPDATE });
      assertOwned(event, userId);

      if (eventData.startDate !== undefined || eventData.endDate !== undefined) {
        const startDate = eventData.startDate ?? event.startDate;
        const endDate = eventData.endDate ?? event.endDate;
        if (!startDate || !endDate || endDate <= startDate) {
          throw validationError("endDate must be after startDate");
        }
      }

      if (cover) previousCover = event.coverCloudinaryPublicId;
      if (location?.locationSource === null && event.locationSource !== null) {
        if (location.location !== event.location || location.latitude !== event.latitude || location.longitude !== event.longitude) {
          throw validationError("Confirm the new event location with an explicit locationSource");
        }
        await event.update({ ...fields, ...image }, { transaction });
      } else {
        if (
          location?.locationSource === "manual" &&
          locationChange?.locationSource === "manual" &&
          locationChange.countryCode === undefined &&
          locationChange.latitude.toFixed(7) === event.latitude?.toFixed(7) &&
          locationChange.longitude.toFixed(7) === event.longitude?.toFixed(7) &&
          location.city === event.city && location.province === event.province
        ) {
          location.countryCode = event.countryCode;
        }
        await event.update({ ...fields, ...location, ...image }, { transaction });
      }
      return this.findById(eventId, userId, transaction);
    }));
    await discardCover(eventId, previousCover);
    return updated;
  }

  async delete(eventId: string, userId: string) {
    const publicId = await sequelize.transaction(async (transaction) => {
      const event = await Event.unscoped().findByPk(eventId, { transaction, lock: transaction.LOCK.UPDATE });
      assertVisible(event, userId);
      if (event.sourceType !== "user") throw notFound("Event not found");
      if (event.userId !== userId) {
        throw forbidden("You are not authorized to delete this event");
      }
      await event.destroy({ transaction });
      return event.coverCloudinaryPublicId;
    });
    await discardCover(eventId, publicId);
  }

  async addInterest(eventId: string, userId: string) {
    try {
      await sequelize.transaction(async (transaction) => {
        const event = await Event.findByPk(eventId, { transaction, lock: transaction.LOCK.UPDATE });
        assertVisible(event, userId);
        if (!(await User.scope("personal").findByPk(userId, { attributes: ["userId"], transaction }))) {
          throw notFound("User not found");
        }
        await EventInterest.create({ eventId, userId }, { transaction });
      });
    } catch (error) {
      if (error instanceof UniqueConstraintError) {
        throw conflict("Interest already exists");
      }
      throw error;
    }
  }

  async removeInterest(eventId: string, userId: string) {
    await sequelize.transaction(async (transaction) => {
      const event = await Event.findByPk(eventId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!event || event.sourceType === "user") assertVisible(event, userId);
      const removed = await EventInterest.destroy({ where: { eventId, userId }, transaction });
      if (!removed) {
        throw notFound("Interest not found");
      }
    });
  }

  async findInterestedUsers(eventId: string, userId: string) {
    const event = await Event.findOne({
      where: { eventId, ...visibleEvents(userId) },
      include: [interestedUsers],
    });
    if (!event) {
      throw notFound("Event not found");
    }
    return event;
  }
}

export default new EventService();

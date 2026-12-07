import { Op, type FindAttributeOptions, type FindOptions, type Transaction, UniqueConstraintError } from "sequelize";
import { conflict, forbidden, notFound, validationError } from "../utils/errors";
import type { CreateEventInput, EventAttributes, UpdateEventInput } from "../interfaces/event.interface";
import type { EventListQuery } from "../schemas/event.schema";
import type { GeoQueryInput } from "../schemas/geo.schema";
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

function visibleEvents(userId?: string) {
  return userId
    ? { [Op.or]: [{ isPublic: true }, { userId }] }
    : { isPublic: true };
}

function assertVisible(event: Event | null, userId: string): asserts event is Event {
  if (!event || (!event.isPublic && event.userId !== userId)) {
    throw notFound("Event not found");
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
        [Op.and]: geographic.where,
      },
      order: [[sequelize.col("distance"), "ASC"], ["eventId", "ASC"]],
      limit: 50,
    });
  }

  async create(eventData: CreateEventInput, userId: string) {
    if (eventData.endDate <= eventData.startDate) {
      throw validationError("endDate must be after startDate");
    }
    if (eventData.endDate.getTime() <= Date.now()) {
      throw validationError("endDate must be in the future");
    }

    return Event.create({ ...eventData, userId, isPublic: eventData.isPublic ?? true });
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
      return Event.findAll(options);
    }

    return Event.findAndCountAll({
      ...options,
      distinct: true,
      offset: (page - 1) * limit,
      limit,
    });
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
    return event;
  }

  async update(eventId: string, eventData: UpdateEventInput, userId: string) {
    return sequelize.transaction(async (transaction) => {
      const event = await Event.findByPk(eventId, { transaction, lock: transaction.LOCK.UPDATE });
      assertVisible(event, userId);
      if (event.userId !== userId) {
        throw forbidden("You are not authorized to update this event");
      }

      if (eventData.startDate !== undefined || eventData.endDate !== undefined) {
        const startDate = eventData.startDate ?? event.startDate;
        const endDate = eventData.endDate ?? event.endDate;
        if (!endDate || endDate <= startDate) {
          throw validationError("endDate must be after startDate");
        }
      }

      await event.update(eventData, { transaction });
      return this.findById(eventId, userId, transaction);
    });
  }

  async delete(eventId: string, userId: string) {
    await sequelize.transaction(async (transaction) => {
      const event = await Event.findByPk(eventId, { transaction, lock: transaction.LOCK.UPDATE });
      assertVisible(event, userId);
      if (event.userId !== userId) {
        throw forbidden("You are not authorized to delete this event");
      }
      await event.destroy({ transaction });
    });
  }

  async addInterest(eventId: string, userId: string) {
    try {
      await sequelize.transaction(async (transaction) => {
        const event = await Event.findByPk(eventId, { transaction, lock: transaction.LOCK.UPDATE });
        assertVisible(event, userId);
        if (!(await User.findByPk(userId, { attributes: ["userId"], transaction }))) {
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
      assertVisible(event, userId);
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

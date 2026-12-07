import { Op, type FindOptions, type Transaction, UniqueConstraintError } from "sequelize";
import { conflict, forbidden, notFound, validationError } from "../utils/errors";
import type { CreateEventInput, EventAttributes, UpdateEventInput } from "../interfaces/event.interface";
import type { GetNearbyUsersInput } from "../schemas/radar.schema";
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

class EventService {
  async getNearbyEvents({ latitude, longitude, radius }: GetNearbyUsersInput, userId: string) {
    const origin = sequelize.cast(sequelize.fn("ST_MakePoint", longitude, latitude), "geography");
    const position = sequelize.cast(
      sequelize.fn("ST_MakePoint", sequelize.col("longitude"), sequelize.col("latitude")),
      "geography"
    );

    return Event.findAll({
      attributes: {
        include: [[sequelize.fn("ST_Distance", origin, position), "distance"]],
      },
      where: {
        ...visibleEvents(userId),
        latitude: { [Op.between]: [-90, 90] },
        longitude: { [Op.between]: [-180, 180] },
        [Op.and]: sequelize.where(sequelize.fn("ST_DWithin", origin, position, radius), true),
      },
      order: [[sequelize.literal("distance"), "ASC"]],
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

  async findAll(page: number, limit: number, all: boolean, userId?: string) {
    const options: FindOptions<EventAttributes> = {
      where: visibleEvents(userId),
      include: eventAssociations,
      order: [["eventId", "ASC"]],
    };

    if (all) {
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

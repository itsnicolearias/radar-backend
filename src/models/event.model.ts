import { DataTypes, Model, BelongsToGetAssociationMixin, BelongsToManyGetAssociationsMixin } from "sequelize"
import sequelize from "../config/sequelize"
import { EVENT_PUBLICATION_STATUSES, EVENT_SOURCE_TYPES } from "../constants/event.constants"
import { decimalToNumber } from "../utils/decimal"
import type User from "./user.model"

import type { EventAttributes, EventCreationAttributes } from "../interfaces/event.interface"

type ModelsMap = Record<string, import("sequelize").ModelStatic<import("sequelize").Model<Record<string, unknown>, Record<string, unknown>>>>;

class Event extends Model<EventAttributes, EventCreationAttributes> implements EventAttributes {
  declare eventType: EventAttributes["eventType"]
  declare zone: string | null
  declare eventId: string
  declare userId: string
  declare title: string
  declare description: string | null
  declare location: string | null
  declare venueName: string | null
  declare city: string | null
  declare province: string | null
  declare countryCode: string | null
  declare placeId: string | null
  declare geocodingProvider: string | null
  declare timezone: string | null
  declare locationSource: EventAttributes["locationSource"]
  declare latitude: number | null
  declare longitude: number | null
  declare startDate: Date | null
  declare endDate: Date | null
  declare isPublic: boolean
  declare maxAttendees: number | null
  declare price: number | null
  declare category: string | null
  declare sourceType: EventAttributes["sourceType"]
  declare sourceName: string | null
  declare sourceUrl: string | null
  declare externalId: string | null
  declare organizerName: string | null
  declare publicationStatus: EventAttributes["publicationStatus"]
  declare imageUrl: string | null
  declare coverCloudinaryPublicId: string | null
  declare readonly imageAuthorized: boolean
  declare lastVerifiedAt: Date | null
  declare ticketUrl: string | null
  declare currency: string | null
  declare scheduleType: EventAttributes["scheduleType"]
  declare schedule: EventAttributes["schedule"]
  declare importManualFields: string[] | null
  declare importSnapshot: unknown
  declare importCheckedAt: Date | null

  public readonly createdAt!: Date
  public readonly updatedAt!: Date
  // association mixins
  public getOrganizer!: BelongsToGetAssociationMixin<User>
  public Organizer?: User
  public getInterestedUsers!: BelongsToManyGetAssociationsMixin<User>
  public InterestedUsers?: User[]

  public static associate(models: ModelsMap) {
    Event.belongsTo(models.User, {
      foreignKey: "userId",
      as: "Organizer",
    })
    Event.belongsToMany(models.User, {
      through: "EventInterest",
      as: "InterestedUsers",
      foreignKey: "eventId",
    })
  }
}

Event.init(
  {
    eventType: { type: DataTypes.STRING(5), allowNull: false, defaultValue: "event" },
    zone: { type: DataTypes.STRING(100) },
    eventId: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
      field: "event_id",
    },
    userId: {
      type: DataTypes.UUID,
      allowNull: false,
      field: "user_id",
    },
    title: {
      type: DataTypes.STRING(100),
      allowNull: false,
    },
    description: {
      type: DataTypes.TEXT,
    },
    location: {
      type: DataTypes.STRING(150),
    },
    venueName: { type: DataTypes.STRING(150) },
    city: { type: DataTypes.STRING(100) },
    province: { type: DataTypes.STRING(100) },
    countryCode: { type: DataTypes.STRING(2) },
    placeId: { type: DataTypes.STRING(512) },
    geocodingProvider: { type: DataTypes.STRING(50) },
    timezone: { type: DataTypes.STRING(100) },
    locationSource: { type: DataTypes.STRING(12) },
    latitude: {
      type: DataTypes.DECIMAL(10, 7),
      get() {
        return decimalToNumber(this.getDataValue("latitude"));
      },
    },
    longitude: {
      type: DataTypes.DECIMAL(10, 7),
      get() {
        return decimalToNumber(this.getDataValue("longitude"));
      },
    },
    startDate: {
      type: DataTypes.DATE,
      field: "start_date",
    },
    endDate: {
      type: DataTypes.DATE,
      field: "end_date",
    },
    isPublic: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
      allowNull: false,
      field: "is_public",
    },
    maxAttendees: {
      type: DataTypes.INTEGER,
      field: "max_attendees",
    },
    price: {
      type: DataTypes.DECIMAL(10, 2),
      get() {
        return decimalToNumber(this.getDataValue("price"));
      },
    },
    category: {
      type: DataTypes.STRING,
      allowNull: true,
    },
    scheduleType: { type: DataTypes.STRING(16) },
    schedule: { type: DataTypes.JSONB },
    importManualFields: { type: DataTypes.JSONB },
    importSnapshot: { type: DataTypes.JSONB },
    importCheckedAt: { type: DataTypes.DATE },
    sourceType: {
      type: DataTypes.STRING(10),
      validate: { isIn: [[...EVENT_SOURCE_TYPES]] },
      field: "source_type",
      allowNull: false,
      defaultValue: "user",
    },
    sourceName: {
      type: DataTypes.STRING(150),
      field: "source_name",
    },
    sourceUrl: {
      type: DataTypes.TEXT,
      field: "source_url",
    },
    externalId: {
      type: DataTypes.STRING(255),
      field: "external_id",
    },
    organizerName: {
      type: DataTypes.STRING(150),
      field: "organizer_name",
    },
    publicationStatus: {
      type: DataTypes.STRING(10),
      validate: { isIn: [[...EVENT_PUBLICATION_STATUSES]] },
      field: "publication_status",
      allowNull: false,
      defaultValue: "published",
    },
    imageUrl: {
      type: DataTypes.TEXT,
      field: "image_url",
    },
    coverCloudinaryPublicId: { type: DataTypes.TEXT, field: "cover_cloudinary_public_id" },
    imageAuthorized: {
      type: DataTypes.VIRTUAL(DataTypes.BOOLEAN, ["imageUrl", "publicationStatus"]),
      get() {
        return Boolean(this.getDataValue("imageUrl") && this.getDataValue("publicationStatus") === "published")
      },
    },
    lastVerifiedAt: {
      type: DataTypes.DATE,
      field: "last_verified_at",
    },
    ticketUrl: {
      type: DataTypes.TEXT,
      field: "ticket_url",
    },
    currency: {
      type: DataTypes.STRING(3),
    },
  },
  {
    sequelize,
    tableName: "events",
    defaultScope: { attributes: { exclude: ["importSnapshot", "importCheckedAt", "importManualFields", "coverCloudinaryPublicId"] } },
    timestamps: true,
    underscored: true,
  },
)

export default Event

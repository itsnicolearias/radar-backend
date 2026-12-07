import { DataTypes, Model, BelongsToGetAssociationMixin, BelongsToManyGetAssociationsMixin } from "sequelize"
import sequelize from "../config/sequelize"
import { decimalToNumber } from "../utils/decimal"
import type User from "./user.model"

import type { EventAttributes, EventCreationAttributes } from "../interfaces/event.interface"

type ModelsMap = Record<string, import("sequelize").ModelStatic<import("sequelize").Model<Record<string, unknown>, Record<string, unknown>>>>;

class Event extends Model<EventAttributes, EventCreationAttributes> implements EventAttributes {
  declare eventId: string
  declare userId: string
  declare title: string
  declare description: string | null
  declare location: string | null
  declare latitude: number | null
  declare longitude: number | null
  declare startDate: Date
  declare endDate: Date | null
  declare isPublic: boolean
  declare maxAttendees: number | null
  declare price: number | null
  declare category: string | null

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
      allowNull: false,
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
  },
  {
    sequelize,
    tableName: "events",
    timestamps: true,
    underscored: true,
  },
)

export default Event

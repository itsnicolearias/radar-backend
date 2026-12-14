import { DataTypes, Model, BelongsToGetAssociationMixin } from "sequelize"
import { normalizeInterests } from "../utils/interests"
import sequelize from "../config/sequelize"
import type User from "./user.model"
import { DEFAULT_LANGUAGE, SUPPORTED_LANGUAGES } from "../interfaces/profile.interface"
import type { ProfileAttributes, ProfileCreationAttributes, SupportedLanguage } from "../interfaces/profile.interface"

type ModelsMap = Record<string, import('sequelize').ModelStatic<import('sequelize').Model<Record<string, unknown>, Record<string, unknown>>>>;

class Profile
  extends Model<ProfileAttributes, ProfileCreationAttributes>
  implements ProfileAttributes
{
  public profileId!: string
  public userId!: string
  public language!: SupportedLanguage
  public bio!: string | null
  public age!: number | null
  public country!: string | null
  public province!: string | null
  public photoUrl!: string | null
  public photoStorageProvider!: "cloudinary" | "s3" | null
  public cloudinaryPublicId!: string | null
  public interests!: string[] | null
  public showAge!: boolean
  public showLocation!: boolean
  public distanceRadius!: number
  public readonly createdAt!: Date
  public readonly updatedAt!: Date
  // Association mixins for BelongsTo User
  public getUser!: BelongsToGetAssociationMixin<User>
  public User?: User
  public static associate(models: ModelsMap) {
    Profile.belongsTo(models.User, {
      foreignKey: "userId",
      as: "User",
    })
  }
}

Profile.init(
  {
    profileId: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
      field: "profile_id",
    },
    userId: {
      type: DataTypes.UUID,
      allowNull: false,
      references: {
        model: "users",
        key: "user_id",
      },
      onDelete: "CASCADE",
      field: "user_id",
    },
    language: {
      type: DataTypes.STRING,
      allowNull: false,
      defaultValue: DEFAULT_LANGUAGE,
      validate: {
        isIn: [SUPPORTED_LANGUAGES],
      },
    },
    bio: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
    age: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    country: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },
    province: {
      type: DataTypes.STRING(100),
      allowNull: true,
    },
    photoUrl: {
      type: DataTypes.TEXT,
      allowNull: true,
      field: "photo_url",
    },
    photoStorageProvider: {
      type: DataTypes.STRING(20),
      allowNull: true,
      field: "photo_storage_provider",
      validate: {
        isIn: [["cloudinary", "s3"]],
      },
    },
    cloudinaryPublicId: {
      type: DataTypes.TEXT,
      allowNull: true,
      field: "cloudinary_public_id",
    },
    interests: {
      type: DataTypes.JSONB,
      get(){
        const values=this.getDataValue("interests")
        return Array.isArray(values)?normalizeInterests(values):values
      },
      allowNull: true,
      defaultValue: [],
    },
    showAge: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
      field: "show_age",
    },
    showLocation: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
      field: "show_location",
    },
    distanceRadius: {
      type: DataTypes.INTEGER,
      defaultValue: 1000,
      field: "distance_radius",
    },
    createdAt: {
      type: DataTypes.DATE,
      defaultValue: DataTypes.NOW,
      field: "created_at",
    },
    updatedAt: {
      type: DataTypes.DATE,
      defaultValue: DataTypes.NOW,
      field: "updated_at",
    },
  },
  {
    sequelize,
    tableName: "profiles",
    timestamps: true,
    underscored: true,
  }
)

// Associations are attached via the static `associate` method above

export default Profile

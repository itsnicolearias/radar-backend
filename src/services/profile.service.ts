import { notFound } from "../utils/errors"
import { updateProfileSchema, type UpdateProfileInput } from "../schemas/profile.schema"
import { badData, badRequest } from "@hapi/boom"
import Profile from "../models/profile.model"
import User from "../models/user.model"
import type { IProfileResponse } from "../interfaces/profile.interface"
import { sequelize } from "../models"

export const getProfileByUserId = async (userId: string): Promise<IProfileResponse> => {
  try {
    const profile = await Profile.findOne({
      where: { userId },
      include: [
        {
          model: User,
          as: "User",
          where: { accountType: "personal" },
          attributes: ["userId", "firstName", "lastName", "email", "displayName", "lastLatitude", "lastLongitude", "lastSeenAt", "isVerified", "invisibleMode", "isVisible", "birthDate", "createdAt", "updatedAt"],
        },
      ],
    })

    if (!profile) {
      throw notFound("Profile not found")
    }

    return profile;
  } catch (error) {
    throw badRequest(error);
  }
}



export const updateProfile = async (userId: string, data: UpdateProfileInput) => {
  try {
    const parsed = updateProfileSchema.parse(data)
    let userInfo;
    let profileInfo;
    const profile = await Profile.findOne({ where: { userId } })
    const user = await User.scope("personal").findByPk(userId)

    if (!profile || !user) {
      throw notFound("Profile not found")
    }

    try {
      await sequelize.transaction(async (transaction) => {
        if (parsed.Profile) {
          await profile.update(parsed.Profile, { transaction })
          profileInfo = await profile.reload({ transaction })
        }
        if (parsed.User) {
          await user.update(parsed.User, { transaction })
          userInfo = await user.reload({ transaction })
        }
      })
    } catch (error) {
      throw badData(error)
    }

    return {
      Profile: profileInfo,
      User: userInfo,
    };
  } catch (error) {
    throw badRequest(error);
  }
}

export const deleteProfile = async (userId: string) => {
  try {
    const profile = await Profile.findOne({ where: { userId } })

    if (!profile) {
      throw notFound("Profile not found")
    }

    await profile.destroy()

    return { message: "Profile deleted successfully" }
  } catch (error) {
    throw badRequest(error);
  }
}

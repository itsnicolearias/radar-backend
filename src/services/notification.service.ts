import { badRequest } from "@hapi/boom"
import type { Transaction } from "sequelize"
import { Notification, Profile, User } from "../models"
import type { MarkNotificationsAsReadInput } from "../schemas/notification.schema"
import type {
  INotificationResponse,
  NotificationType,
} from "../interfaces/notification.interface"

export const createNotification = async (
  userId: string,
  type: NotificationType,
  message: string,
  transaction?: Transaction,
): Promise<INotificationResponse> => {
  try {
    const notification = await Notification.create({
      userId,
      type,
      message,
      isRead: false,
    }, { transaction })

    return {
      notificationId: notification.notificationId,
      userId: notification.userId,
      type: notification.type,
      message: notification.message,
      isRead: notification.isRead,
      createdAt: notification.createdAt,
      updatedAt: notification.updatedAt,
    };
  } catch (error) {
    throw badRequest(error);
  }
}

export const getNotificationsByUserId = async (userId: string) => {
  try {
    const notifications = await Notification.findAll({
      where: { userId },
      order: [["createdAt", "DESC"]],
      include: [
        {
                model: User,
                as: "User",
                attributes: {
                  exclude: ["passwordHash", "emailVerificationToken", "googleId", "isVerified", "email", "birthDate", "firstName", "lastName"],
                  include: [ "userId", "displayName"  ],
                }, 
                include: [
                  {
                    model: Profile,
                    as: "Profile",
                    attributes: ["photoUrl"],
                  },
                ],
              },
      ]        
    })

    return notifications
  } catch (error) {
    throw badRequest(error);
  }
}

export const markNotificationsAsRead = async (userId: string, data: MarkNotificationsAsReadInput) => {
  try {
    await Notification.update(
      { isRead: true },
      {
        where: {
          notificationId: data.notificationIds,
          userId,
        },
      }
    )

    return { message: "Notifications marked as read" }
  } catch (error) {
    throw badRequest(error);
  }
}

export const getUnreadNotificationCount = async (userId: string) => {
  try {
    const count = await Notification.count({
      where: {
        userId,
        isRead: false,
      },
    })

    return { count }
  } catch (error) {
    throw badRequest(error);
  }
}

export const deleteNotification = async (notificationId: string, userId: string) => {
  try {
    await Notification.destroy({
      where: {
        notificationId,
        userId,
      },
    })

    return { message: "Notification deleted successfully" }
  } catch (error) {
    throw badRequest(error);
  }
}

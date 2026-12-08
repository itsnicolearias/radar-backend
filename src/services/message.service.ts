import { notFound, badRequest } from '../utils/errors';
import type { SendMessageInput, MarkAsReadInput } from '../schemas/message.schema';
import { Op } from 'sequelize';
import Message from "../models/message.model"
import Signal from '../models/signal.model';
import User from "../models/user.model";
import Connection from "../models/connection.model";
import Profile from "../models/profile.model";
import type {
  IMessageResponse,
} from "../interfaces/message.interface"
import { _ConnectionStatus } from '../interfaces/connection.interface';
import { getNearbyUsers } from './radar.service';
import { IRadarUserResponse } from '../interfaces/radar.interface';
import { sequelize } from '../models';
import { getUserById } from './user.service';
import { createNotification } from './notification.service';
import { NotificationType } from '../interfaces/notification.interface';

export const sendMessage = async (senderId: string, data: SendMessageInput): Promise<IMessageResponse> => {
  try {
    if (senderId === data.receiverId) {
      throw badRequest("Cannot send message to yourself");
    }

  const sender = await User.scope("personal").findByPk(senderId);
  if (!sender) {
    throw notFound("Sender not found");
  }

  const receiver = await User.scope("personal").findByPk(data.receiverId);
  if (!receiver) {
    throw notFound("Receiver not found");
  }

  if (data.signalId) {
    if (!sender.isVisible) {
      throw badRequest("You cannot reply to signals while invisible");
    }

    if (!sender.lastLatitude || !sender.lastLongitude) {
      throw badRequest("Your location is not available");
    }

    const signal = await Signal.findByPk(data.signalId, {
      include: [{ model: User, as: "Sender", attributes: [], where: { accountType: "personal" } }],
    });
    if (!signal) {
      throw notFound("Signal not found");
    }

    const radarConnections = receiver.lastLatitude === null || receiver.lastLongitude === null
      ? []
      : await getNearbyUsers(receiver.userId, {
        latitude: Number(receiver.lastLatitude),
        longitude: Number(receiver.lastLongitude),
        radius: 5000,
      });
    const isReceiverInRadar = radarConnections.some(
      (connection: IRadarUserResponse) => connection.userId === signal.senderId
    );

    if (signal.senderId !== data.receiverId && !isReceiverInRadar) {
      throw badRequest("Signal does not belong to the receiver or is not in their radar");
    }
  } else {
    const connection = await Connection.findOne({
      where: {
        [Op.or]: [
          { senderId, receiverId: data.receiverId, status: _ConnectionStatus.ACCEPTED },
          { senderId: data.receiverId, receiverId: senderId, status: _ConnectionStatus.ACCEPTED },
        ],
      },
    });

    if (!connection) {
      throw badRequest("You can only send messages to accepted connections");
    }
  }

  const message = await Message.create({
    senderId,
    receiverId: data.receiverId,
    content: data.content,
    signalId: data.signalId,
    isRead: false,
  });

  const messageResponse: IMessageResponse = message.toJSON();

  if (message.signalId) {
    const signal = await Signal.findByPk(message.signalId);
    if (signal) {
      messageResponse.Signal = signal.toJSON();
    }

    await createNotification(
    data.receiverId,
    NotificationType.NEW_MESSAGE,
    `${sender?.displayName} ha respondido tu señal`
  )

  } else {
    await createNotification(
    data.receiverId,
    NotificationType.NEW_MESSAGE,
    `${sender?.displayName} te ha enviado un nuevo mensaje`
  )
  }

  

  return messageResponse;
  } catch (error) {
    throw badRequest(error);
  }
}

export const getRecentConversations = async (
  userId: string,
  page = 1,
  limit = 10,
  all = false
) => {
  try {
    // 1️⃣ Buscar todos los mensajes del usuario
    const messages = await Message.findAll({
      where: {
        [Op.or]: [{ senderId: userId }, { receiverId: userId }],
        [Op.not]: {
          deletedFor: {
            [Op.contains]: [userId],
          },
        },
      },
      order: [['createdAt', 'DESC']],
    })

    const logguedUser = await getUserById(userId);

    // 2️⃣ Agrupar por el otro usuario
    const seen = new Set<string>()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const conversations: any[] = []

    for (const msg of messages) {
      const otherUserId =
        msg.senderId === userId ? msg.receiverId : msg.senderId

      if (!otherUserId || seen.has(otherUserId)) continue
      seen.add(otherUserId)

      const otherUser = await User.scope("personal").findByPk(otherUserId, {
        attributes: {
          exclude: ["passwordHash", "emailVerificationToken", "isVerified", "email", "birthDate", "firstName", "lastName"],
          include: [
            [
              sequelize.fn(
                'ST_Distance',
                sequelize.cast(
                  sequelize.fn('ST_MakePoint', logguedUser.lastLongitude, logguedUser.lastLatitude),
                  'geography'
                ),
                sequelize.cast(
                  sequelize.fn('ST_MakePoint', sequelize.col('last_longitude'), sequelize.col('last_latitude')),
                  'geography'
                )
              ),
              'distance',
            ],
            "userId", "displayName"
          ],
          
        }, 
        raw: true,
        include: [
          {
            model: Profile,
            attributes: [ "photoUrl", "age"],
            as: "Profile"

          },
        ],
      })

      if (!otherUser) continue;

      const unreadCount = await Message.count({
        where: {
          senderId: otherUserId,
          receiverId: userId,
          isRead: false,
          [Op.not]: {
            deletedFor: {
              [Op.contains]: [userId],
            },
          },
        },
      })

      conversations.push({
        conversationId: `${userId}-${otherUserId}`,
        user: otherUser,
        lastMessage: {
          content: msg.content,
          createdAt: msg.createdAt,
          isRead: msg.isRead,
          senderId: msg.senderId,
        },
        unreadCount,
      })
    }

    // 3️⃣ Paginación simple
    const paginated = all
      ? conversations
      : conversations.slice((page - 1) * limit, page * limit)

    return { conversations: paginated, total: conversations.length }
  } catch (error) {
    throw badRequest(error)
  }
}

export const getMessagesBetweenUsers = async (userId1: string, userId2: string) => {
  try {
    const logguedUser = await getUserById(userId1);

    const messages = await Message.findAll({
      where: {
        [Op.or]: [
          { senderId: userId1, receiverId: userId2 },
          { senderId: userId2, receiverId: userId1 },
        ],
        [Op.not]: {
          deletedFor: {
            [Op.contains]: [userId1],
          },
        },
      },
      include: [
        {
          model: User,
          as: "Sender",
          where: { accountType: "personal" },
          attributes: {
            exclude: ["passwordHash", "emailVerificationToken", "isVerified", "email", "birthDate", "firstName", "lastName"],
            include: [
              [
                sequelize.fn(
                  'ST_Distance',
                  sequelize.cast(
                    sequelize.fn('ST_MakePoint', logguedUser.lastLongitude, logguedUser.lastLatitude),
                    'geography'
                  ),
                  sequelize.cast(
                    sequelize.fn('ST_MakePoint', sequelize.col('Sender.last_longitude'), sequelize.col('Sender.last_latitude')),
                    'geography'
                  )
                ),
                'distance',
              ],
            ],
          }, 
          include: [
            {
              model: Profile,
              as: "Profile",
              attributes: ["photoUrl", "bio", "age", "interests", "province", "showAge", "showLocation"],
            },
          ],
        },
        {
          model: User,
          as: "Receiver",
          where: { accountType: "personal" },
          attributes: {
            exclude: ["passwordHash", "emailVerificationToken", "isVerified", "email", "birthDate", "firstName", "lastName"],
            include: [
              [
                sequelize.fn(
                  'ST_Distance',
                  sequelize.cast(
                    sequelize.fn('ST_MakePoint', logguedUser.lastLongitude, logguedUser.lastLatitude),
                    'geography'
                  ),
                  sequelize.cast(
                    sequelize.fn('ST_MakePoint', sequelize.col('Receiver.last_longitude'), sequelize.col('Receiver.last_latitude')),
                    'geography'
                  )
                ),
                'distance',
              ],
            ],
          }, 
          include: [
            {
              model: Profile,
              as: "Profile",
              attributes: ["photoUrl", "bio", "age", "interests", "province", "showAge", "showLocation"],
            },
          ],
        },
        "Signal",
      ],
      order: [["createdAt", "ASC"]],
    });

    return messages;
  } catch (error) {
    throw badRequest(error);
  }
}

export const markMessagesAsRead = async (userId: string, data: MarkAsReadInput) => {
  try {
    await Message.update(
      { isRead: true },
      {
        where: {
          messageId: data.messageIds,
          receiverId: userId,
          [Op.not]: {
            deletedFor: {
              [Op.contains]: [userId],
            },
          },
        },
      }
    )

    return { message: "Messages marked as read" }
  } catch (error) {
    throw badRequest(error);
  }
}

export const getUnreadMessageCount = async (userId: string) => {
  try {
    const count = await Message.count({
      include: [{ model: User, as: "Sender", attributes: [], where: { accountType: "personal" } }],
      where: {
        receiverId: userId,
        isRead: false,
        [Op.not]: {
          deletedFor: {
            [Op.contains]: [userId],
          },
        },
      },
    })

    return { count }
  } catch (error) {
    throw badRequest(error);
  }
}

export const deleteMessage = async (messageId: string, userId: string) => {
  try {
    const message = await Message.findByPk(messageId);
    if (!message) {
      throw notFound("Message not found");
    }

    if (message.senderId !== userId && message.receiverId !== userId) {
      throw badRequest("You are not a participant in this conversation");
    }

    if (!message.deletedFor.includes(userId)) {
      const updatedDeletedFor = [...message.deletedFor, userId];
      await message.update({ deletedFor: updatedDeletedFor });
    }

    return { message: "Message deleted successfully" };
  } catch (error) {
    throw badRequest(error);
  }
};

export const deleteConversation = async (userId: string, otherUserId: string) => {
  const transaction = await sequelize.transaction();
  try {
    const messages = await Message.findAll(
      {
        where: {
          [Op.or]: [
            { senderId: userId, receiverId: otherUserId },
            { senderId: otherUserId, receiverId: userId },
          ],
          [Op.not]: {
            deletedFor: {
              [Op.contains]: [userId],
            },
          },
        },
        //transaction,
      }
    );

    messages.forEach(async m => {
      const message = await Message.findByPk(m.messageId);
      if (message) {
        await message.update({ deletedFor: [...message.deletedFor, userId] });
        //message.deletedFor = [...message.deletedFor, userId];
      //await message.save({ transaction });
      //await transaction.commit();
      }
      
      
    });

    //await transaction.commit();
    return { message: "Conversation deleted successfully" };
  } catch (error) {
    await transaction.rollback();
    throw badRequest(error);
  }
};

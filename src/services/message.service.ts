import { notFound, badRequest } from '../utils/errors';
import type { SendMessageInput, MarkAsReadInput } from '../schemas/message.schema';
import { Op } from 'sequelize';
import Message from "../models/message.model"
import Signal from '../models/signal.model';
import User from "../models/user.model";
import Profile from "../models/profile.model";
import type {
  IMessageResponse,
} from "../interfaces/message.interface"
import { getNearbyUsers } from './radar.service';
import { sequelize } from '../models';
import { radarPresence } from "./radar-presence.service";
import { createNotification } from './notification.service';
import { NotificationType } from '../interfaces/notification.interface';

import { publicUserContext, publicUserInclude, contextUserAttributes } from "./user-directory.service";

export const sendMessage = async (senderId: string, data: SendMessageInput): Promise<IMessageResponse> => {
  const sender = await User.scope("personal").findByPk(senderId, { include: "Profile" });
  if (!sender) {
    throw badRequest("Sender not found");
  }

  const receiver = await User.scope("personal").findByPk(data.receiverId, { include: "Profile" });
  if (!receiver) {
    throw badRequest("Receiver not found");
  }
  if (sender.userId === receiver.userId) {
    throw badRequest("Cannot send message to yourself");
  }

  let signal: Signal | null = null;
  if (data.signalId) {
    if (sender.lastLatitude == null || sender.lastLongitude == null) {
      throw badRequest("Your location is not available");
    }

    signal = await Signal.findByPk(data.signalId, {
      attributes: { exclude: ["viewCount"] },
      include: [{ model: User, as: "Sender", attributes: [], where: { accountType: "personal" } }],
    });
    if (!signal) {
      throw badRequest("Signal not found");
    }

    if (signal.senderId !== receiver.userId) {
      const { visible, coordinates } = radarPresence(receiver);
      const radarConnections = visible && coordinates
        ? await getNearbyUsers(receiver.userId, { ...coordinates, radius: 5000 })
        : [];
      const signalSenderId = signal.senderId;
      if (!radarConnections.some((connection) => connection.userId === signalSenderId)) {
        throw badRequest("Signal does not belong to the receiver or is not in their radar");
      }
    }
  }

  // Messages in either direction are the history for this pair. Starting a chat only inserts a message.
  return sequelize.transaction(async (transaction) => {
    const message = await Message.create({
      senderId: sender.userId,
      receiverId: receiver.userId,
      content: data.content,
      signalId: data.signalId,
      isRead: false,
    }, { transaction });

    const messageResponse: IMessageResponse = {
      ...message.toJSON(),
      Sender: publicUserContext(sender),
      Receiver: publicUserContext(receiver),
    };
    if (signal) {
      messageResponse.Signal = signal.toJSON();
    }

    await createNotification(
      receiver.userId,
      NotificationType.NEW_MESSAGE,
      signal
        ? `${sender.displayName} ha respondido tu señal`
        : `${sender.displayName} te ha enviado un nuevo mensaje`,
      transaction,
    );

    if (signal) {
      await createNotification(
        signal.senderId,
        NotificationType.SIGNAL_REPLY,
        `${sender.firstName} has replied to your signal.`,
        transaction,
      );
    }

    return messageResponse;
  });
};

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
        attributes: contextUserAttributes,
        include: [
          {
            model: Profile,
            attributes: ["photoUrl", "age", "showAge"],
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
        user: publicUserContext(otherUser),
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
        publicUserInclude("Sender"),
        publicUserInclude("Receiver"),
        { association: "Signal", attributes: { exclude: ["viewCount"] } },
      ],
      order: [["createdAt", "ASC"]],
    });

    return messages.map((message) => ({
      ...message.get({ plain: true }),
      Sender: message.Sender && publicUserContext(message.Sender),
      Receiver: message.Receiver && publicUserContext(message.Receiver),
    }));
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
  try {
    await sequelize.transaction(async (transaction) => {
      const messages = await Message.findAll({
        where: {
          [Op.or]: [
            { senderId: userId, receiverId: otherUserId },
            { senderId: otherUserId, receiverId: userId },
          ],
          [Op.not]: { deletedFor: { [Op.contains]: [userId] } },
        },
        attributes: ["messageId", "deletedFor"],
        order: [["messageId", "ASC"]],
        transaction,
        lock: transaction.LOCK.UPDATE,
      });

      for (const message of messages) {
        await message.update({ deletedFor: [...message.deletedFor, userId] }, { transaction });
      }
    });
    return { message: "Conversation deleted successfully" };
  } catch (error) {
    throw badRequest(error);
  }
};

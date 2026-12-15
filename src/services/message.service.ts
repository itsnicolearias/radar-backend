import { notFound, badRequest } from "../utils/errors"
import type { SendMessageInput, MarkAsReadInput } from "../schemas/message.schema"
import { Op } from "sequelize"
import Message from "../models/message.model"
import Signal from "../models/signal.model"
import User from "../models/user.model"
import Profile from "../models/profile.model"
import type { IMessageResponse } from "../interfaces/message.interface"
import { eligibleSignal } from "./signal.service"
import { tooManyRequests, forbidden } from "@hapi/boom"
import { sequelize } from "../models"

import { createNotification } from "./notification.service"
import { NotificationType } from "../interfaces/notification.interface"

import { publicUserContext, publicUserInclude, serializeParticipant } from "./user-directory.service"

export const sendMessage = async (
  senderId: string,
  data: SendMessageInput,
  sessionId?: string
): Promise<IMessageResponse> => {
  const sender = await User.scope("personal").findByPk(senderId, { include: "Profile" })
  if (!sender) {
    throw badRequest("Sender not found")
  }

  const receiver = await User.scope("personal").findByPk(data.receiverId, { include: "Profile" })
  if (!receiver) {
    throw badRequest("Receiver not found")
  }
  if (sender.userId === receiver.userId) {
    throw badRequest("Cannot send message to yourself")
  }

  return sequelize.transaction(async (transaction) => {
    let signal: Signal | null = null
    if (data.signalId) {
      // Serialize replies per sender while allowing KEY SHARE for the receiver FK in a concurrent reply.
      await User.findByPk(senderId, { attributes: ["userId"], transaction, lock: transaction.LOCK.NO_KEY_UPDATE })
      const author = await eligibleSignal(data.signalId, senderId, sessionId, transaction)
      if (author !== receiver.userId) throw forbidden("Only the author can receive a reply")
      const replies = await Message.count({
        transaction,
        where: { senderId, signalId: { [Op.ne]: null }, createdAt: { [Op.gt]: new Date(Date.now() - 60000) } },
      })
      if (replies >= 10) throw tooManyRequests("Signal reply limit reached")
      signal = await Signal.findByPk(data.signalId, {
        transaction,
        attributes: ["signalId", "senderId", "note", "createdAt"],
      })
      if (!signal) throw notFound("Signal not found")
    }
    const message = await Message.create(
      {
        senderId: sender.userId,
        receiverId: receiver.userId,
        content: data.content,
        signalId: data.signalId,
        isRead: false,
      },
      { transaction }
    )

    const messageResponse: IMessageResponse = {
      messageId: message.messageId,
      content: message.content,
      senderId: message.senderId,
      receiverId: message.receiverId,
      signalId: message.signalId,
      createdAt: message.createdAt,
      updatedAt: message.updatedAt,
      isRead: message.isRead,
      Sender: publicUserContext(sender),
      Receiver: publicUserContext(receiver),
    }
    if (signal) {
      messageResponse.Signal = signal.toJSON()
    }

    const nick = sender.displayName || sender.username || "Radar"
    const en = receiver.Profile?.language === "en"
    const action = signal
      ? en
        ? "replied to your signal"
        : "respondió tu señal"
      : en
        ? "sent you a new message"
        : "te envió un mensaje"
    await createNotification(
      receiver.userId,
      signal ? NotificationType.SIGNAL_REPLY : NotificationType.NEW_MESSAGE,
      `${nick} ${action}`,
      transaction
    )

    return messageResponse
  })
}

export const getRecentConversations = async (userId: string, page = 1, limit = 10, all = false) => {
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
      order: [["createdAt", "DESC"]],
    })

    // 2️⃣ Agrupar por el otro usuario
    const seen = new Set<string>()
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const conversations: any[] = []

    for (const msg of messages) {
      const otherUserId = msg.senderId === userId ? msg.receiverId : msg.senderId

      if (!otherUserId || seen.has(otherUserId)) continue
      seen.add(otherUserId)

      const otherUser = await User.scope("personal").findByPk(otherUserId, {
        attributes: ["userId", "displayName", "username"],
        include: [
          {
            model: Profile,
            attributes: ["photoUrl", "age", "showAge"],
            as: "Profile",
          },
        ],
      })

      if (!otherUser) continue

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
        user: serializeParticipant(otherUser),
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
    const paginated = all ? conversations : conversations.slice((page - 1) * limit, page * limit)

    return { conversations: paginated, total: conversations.length }
  } catch (error) {
    throw badRequest(error)
  }
}

export const getMessagesBetweenUsers = async (userId1: string, userId2: string) => {
  try {
    const messages = await Message.findAll({
      attributes: ["messageId", "content", "senderId", "receiverId", "signalId", "createdAt", "isRead"],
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
        { association: "Signal", attributes: ["signalId", "senderId", "createdAt", "note"] },
      ],
      order: [["createdAt", "ASC"]],
    })

    return messages.map((message) => ({
      ...message.get({ plain: true }),
      Sender: serializeParticipant(message.Sender),
      Receiver: serializeParticipant(message.Receiver),
    }))
  } catch (error) {
    throw badRequest(error)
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
    throw badRequest(error)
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
    throw badRequest(error)
  }
}

export const deleteMessage = async (messageId: string, userId: string) => {
  try {
    const message = await Message.findByPk(messageId)
    if (!message) {
      throw notFound("Message not found")
    }

    if (message.senderId !== userId && message.receiverId !== userId) {
      throw badRequest("You are not a participant in this conversation")
    }

    if (!message.deletedFor.includes(userId)) {
      const updatedDeletedFor = [...message.deletedFor, userId]
      await message.update({ deletedFor: updatedDeletedFor })
    }

    return { message: "Message deleted successfully" }
  } catch (error) {
    throw badRequest(error)
  }
}

export const deleteConversation = async (userId: string, otherUserId: string) => {
  await sequelize.query(
    `UPDATE messages SET deleted_for=deleted_for || jsonb_build_array($1::text)
    WHERE ((sender_id=$1::uuid AND receiver_id=$2) OR (sender_id=$2 AND receiver_id=$1::uuid))
      AND NOT deleted_for @> jsonb_build_array($1::text)`,
    { bind: [userId, otherUserId] }
  )
  return { message: "Conversation deleted successfully" }
}

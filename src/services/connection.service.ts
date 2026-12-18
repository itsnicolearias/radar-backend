import { notFound, badRequest, conflict } from "../utils/errors"
import type { CreateConnectionInput, UpdateConnectionInput } from "../schemas/connection.schema"
import { Op } from "sequelize"
import User from "../models/user.model"
import Connection from "../models/connection.model"
import { _ConnectionStatus, type IConnectionResponse } from "../interfaces/connection.interface"
import { sequelize } from "../models"

import { createNotification } from "./notification.service"
import { NotificationType } from "../interfaces/notification.interface"
import { publicUserContext, publicUserInclude, serializeParticipant } from "./user-directory.service"

export const createConnection = async (senderId: string, data: CreateConnectionInput): Promise<IConnectionResponse> => {
  try {
    if (senderId === data.receiverId) {
      throw badRequest("Cannot send connection request to yourself")
    }

    const receiver = await User.scope("personal").findByPk(data.receiverId)
    if (!receiver) {
      throw notFound("Receiver not found")
    }

    const sender = await User.scope("personal").findByPk(senderId)
    if (!sender) {
      throw notFound("Sender not found")
    }

    return await sequelize.transaction(async (transaction) => {
      // Opposite-direction requests share the same lock.
      const pair = [senderId, data.receiverId.toLowerCase()].sort().join(":")
      await sequelize.query("SELECT pg_advisory_xact_lock(806,hashtext($1))", { bind: [pair], transaction })
      const existingConnection = await Connection.findOne({
        transaction,
        where: {
          [Op.or]: [
            { senderId, receiverId: data.receiverId },
            { senderId: data.receiverId, receiverId: senderId },
          ],
        },
      })

      if (existingConnection) {
        throw conflict("Connection request already exists")
      }

      const connection = await Connection.create(
        {
          senderId,
          receiverId: data.receiverId,
          status: _ConnectionStatus.PENDING,
        },
        { transaction }
      )

      await createNotification(
        data.receiverId,
        NotificationType.CONNECTION_REQUEST,
        `${sender.displayName || sender.username || "Radar"} te ha enviado una solicitud de amistad`,
        transaction
      )

      return connection
    })
  } catch (error) {
    throw badRequest(error)
  }
}

export const updateConnection = async (connectionId: string, userId: string, data: UpdateConnectionInput) => {
  return sequelize.transaction(async (transaction) => {
    const connection = await Connection.findByPk(connectionId, {
      include: [publicUserInclude("Sender"), publicUserInclude("Receiver")],
      transaction,
      lock: { level: transaction.LOCK.UPDATE, of: Connection },
    })

    if (!connection || !connection.Sender || !connection.Receiver) {
      throw notFound("Connection not found")
    }
    if (connection.receiverId !== userId) throw badRequest("Only the receiver can update the connection status")
    if (connection.status !== _ConnectionStatus.PENDING) throw badRequest("Connection has already been processed")

    await connection.update({ status: data.status }, { transaction })

    if (data.status === _ConnectionStatus.ACCEPTED) {
      const { displayName, username } = connection.Receiver
      await createNotification(
        connection.senderId,
        NotificationType.CONNECTION_ACCEPT,
        `${displayName || username} ha aceptado solicitud de amistad`,
        transaction
      )
    }

    return {
      ...connection.get({ plain: true }),
      Sender: publicUserContext(connection.Sender),
      Receiver: publicUserContext(connection.Receiver),
    }
  })
}

const serializeConnection = (connection: Connection) => ({
  ...connection.get({ plain: true }),
  Sender: serializeParticipant(connection.Sender),
  Receiver: serializeParticipant(connection.Receiver),
})

export const getConnectionsByUserId = async (userId: string) => {
  try {
    const connections = await Connection.findAll({
      where: {
        [Op.or]: [{ senderId: userId }, { receiverId: userId }],
        [Op.and]: [{ status: "accepted" }],
      },
      include: [publicUserInclude("Sender"), publicUserInclude("Receiver")],
      order: [["createdAt", "DESC"]],
    })
    return connections.map(serializeConnection)
  } catch (error) {
    throw badRequest(error)
  }
}

export const getPendingConnections = async (userId: string) => {
  try {
    const connections = await Connection.findAll({
      where: {
        receiverId: userId,
        status: "pending",
      },
      include: [publicUserInclude("Sender"), publicUserInclude("Receiver")],
      order: [["createdAt", "DESC"]],
    })
    return connections.map(serializeConnection)
  } catch (error) {
    throw badRequest(error)
  }
}

export const getMyPendingConnections = async (userId: string) => {
  try {
    const connections = await Connection.findAll({
      where: {
        senderId: userId,
        status: "pending",
      },
      include: [publicUserInclude("Sender"), publicUserInclude("Receiver")],
      order: [["createdAt", "DESC"]],
    })
    return connections.map(serializeConnection)
  } catch (error) {
    throw badRequest(error)
  }
}

export const deleteConnection = async (connectionId: string, userId: string) => {
  try {
    const connection = await Connection.findByPk(connectionId)

    if (!connection) {
      throw notFound("Connection not found")
    }

    if (connection.senderId !== userId && connection.receiverId !== userId) {
      throw badRequest("You can only delete your own connections")
    }

    await connection.destroy()

    return { message: "Connection deleted successfully" }
  } catch (error) {
    throw badRequest(error)
  }
}

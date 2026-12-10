/* eslint-disable @typescript-eslint/no-explicit-any */
import { Server as SocketIOServer } from "socket.io"
import type { Server as HTTPServer } from "http"
import { verifyPersonalToken } from "../middlewares/auth.middleware"
import { User } from "../models"
import logger from "../utils/logger"
import { getNearbyAll } from "../services/radar.service"
import { config } from "./config"
import { sendMessageSchema } from "../schemas/message.schema"
import { sendMessage } from "../services/message.service"
import type { IMessageResponse } from "../interfaces/message.interface"
import { handleError, validationError } from "../utils/errors"

type MessageAcknowledgement = (_result:
  | { success: true; data: IMessageResponse }
  | { success: false; statusCode: number; message: string }
) => void

export interface SocketUser {
  userId: string
  email: string
}

export interface AuthenticatedSocket {
  id: string
  user: SocketUser
  join: (_room: string) => void
  leave: (_room: string) => void
  emit: (_event: string, ..._args: any[]) => void

  on: (_event: string, _callback: (..._args: any[]) => void) => void
}

const userSockets = new Map<string, string>()

export const initializeSocket = (httpServer: HTTPServer): SocketIOServer => {
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: config.clientUrl || "*",
      methods: ["GET", "POST"],
      credentials: true,
    },
  })

  io.use(async (socket: any, next) => {
    try {
      const token = socket.handshake.auth.token

      if (!token) {
        return next(new Error("Authentication error: No token provided"))
      }

      const decoded = await verifyPersonalToken(token)
      socket.user = decoded
      next()
    } catch {
      next(new Error("Authentication error: Invalid token"))
    }
  })

  io.on("connection", (socket: any) => {
    const userId: string = socket.user.userId.toLowerCase()
    logger.info(`User connected: ${userId}`)

    userSockets.set(userId, socket.id)

    socket.join(`user:${userId}`)

    socket.on("update-location", async (data: { latitude: number; longitude: number }) => {
      try {
        logger.debug(`Location update from ${userId}`, data)

        const user = await User.scope("personal").findByPk(userId)
        if (user) {
          await user.update({
            lastLatitude: data.latitude,
            lastLongitude: data.longitude,
            lastSeenAt: new Date(),
          })

          if ((user.isVerified || config.radarAllowUnverifiedUsers) && user.isVisible && !user.invisibleMode) {
            io.emit("location-updated", {
              userId,
              latitude: data.latitude,
              longitude: data.longitude,
              timestamp: new Date(),
            })
          }
        }
      } catch (error) {
        logger.error("Error updating location:", error)
      }
    })

    socket.on("toggle-visibility", async (data: { isVisible: boolean }) => {
      try {
        logger.debug(`Visibility toggle from ${userId}`, data)

        const user = await User.scope("personal").findByPk(userId)
        if (user) {
          await user.update({ isVisible: data.isVisible })

          socket.emit("visibility-updated", {
            userId,
            isVisible: user.isVisible,
            timestamp: new Date(),
          })
        }
      } catch (error) {
        logger.error("Error toggling visibility:", error)
      }
    })

    socket.on("send-message", async (data: unknown, ack?: MessageAcknowledgement) => {
      try {
        const input = sendMessageSchema.safeParse(data)
        if (!input.success) throw validationError(input.error.issues.map(({ message }) => message).join(", "))

        const message = await sendMessage(userId, input.data)
        emitNewMessage(message, io)
        if (typeof ack === "function") ack({ success: true, data: message })
      } catch (error) {
        const response = handleError(error as Error)
        const failure = { success: false as const, statusCode: response.output.statusCode, message: response.message }
        if (typeof ack === "function") ack(failure)
        else socket.emit("message-error", failure)
      }
    })

    socket.on("connection-request", (data: { receiverId: string }) => {
      logger.debug(`Connection request from ${userId} to ${data.receiverId}`)

      const receiverSocketId = userSockets.get(data.receiverId)
      if (receiverSocketId) {
        io.to(receiverSocketId).emit("new-connection-request", {
          senderId: userId,
          timestamp: new Date(),
        })
      }
    })

    socket.on("connection-accepted", (data: { senderId: string }) => {
      logger.debug(`Connection accepted by ${userId} for ${data.senderId}`)

      const senderSocketId = userSockets.get(data.senderId)
      if (senderSocketId) {
        io.to(senderSocketId).emit("connection-request-accepted", {
          acceptedBy: userId,
          timestamp: new Date(),
        })
      }
    })

    socket.on("typing", (data: { receiverId: string }) => {
      const receiverSocketId = userSockets.get(data.receiverId)
      if (receiverSocketId) {
        io.to(receiverSocketId).emit("user-typing", {
          userId,
        })
      }
    })

    socket.on("stop-typing", (data: { receiverId: string }) => {
      const receiverSocketId = userSockets.get(data.receiverId)
      if (receiverSocketId) {
        io.to(receiverSocketId).emit("user-stopped-typing", {
          userId,
        })
      }
    })

    socket.on("disconnect", () => {
      logger.info(`User disconnected: ${userId}`)
      userSockets.delete(userId)
    })

    socket.on("nearby:fetch", async ({ lat, lng, radius }: { lat: number; lng: number; radius: number }) => {
      try {
        const data = await getNearbyAll(userId, { latitude: lat, longitude: lng, radius });
        socket.emit("nearby:update", data);
      } catch (error) {
        logger.error("Error fetching nearby data:", error);
      }
    });
  })

  return io
}

let io: SocketIOServer | null = null;

export const getSocketIo = (): SocketIOServer => {
  if (!io) {
    throw new Error('Socket.IO has not been initialized.');
  }
  return io;
};

export const setSocketIo = (newIo: SocketIOServer): void => {
  io = newIo;
};

export const emitNewMessage = (message: IMessageResponse, socketServer = io): void => {
  socketServer?.to(`user:${message.receiverId}`).emit("new-message", {
    ...message,
    timestamp: message.createdAt,
  })
  if (message.Signal) {
    socketServer?.to(`user:${message.Signal.senderId}`).emit("signal:reply", {
      fromUser: message.senderId,
      messagePreview: message.content,
      signalId: message.Signal.signalId,
    })
  }
}

export default { initializeSocket, getSocketIo, setSocketIo };

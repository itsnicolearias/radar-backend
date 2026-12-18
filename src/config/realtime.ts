import type { Server } from "socket.io"

let server: Server | undefined
export function registerRealtime(io: Server) {
  server = io
}
export function invalidateEvents() {
  server?.emit("events:changed")
}
export function invalidateRadar() {
  server?.emit("radar:changed")
}
export function disconnectAccount(userId: string) {
  server?.in(`user:${userId}`).disconnectSockets(true)
  invalidateRadar()
}
export function disconnectSession(userId: string, sessionId: string) {
  server?.in(`session:${userId}:${sessionId}`).disconnectSockets(true)
}

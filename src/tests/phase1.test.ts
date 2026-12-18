import { NotificationType } from "../interfaces/notification.interface"
import http from "node:http"
import { once } from "node:events"
import type { AddressInfo } from "node:net"
import persistentRadar from "../migrations/20261218120000-persistent-radar"
import { expirePasswordResets } from "../services/password.service"
import { io, type Socket } from "socket.io-client"
import request from "supertest"
import { QueryTypes } from "sequelize"
import app from "../app"
import { swaggerSpec } from "../config/swagger"
import { config } from "../config/config"
import { initializeSocket } from "../config/socket"
import { sendEmail } from "../config/email"
import { center, planId, phase1Fixtures } from "../commands/phase1-fixtures"
import { generateToken } from "../utils/jwt"
import { Event, Message, Notification, sequelize, Signal, User } from "../models"
import seedRadar from "../seeders/20261208121500-create-radar-institutional-account"
import { runStoredImport } from "../services/event-import/event-import.postgres"
import { proximity } from "../services/radar.service"
import * as cloudinary from "../services/image-storage/cloudinary.provider"
import * as setup from "./setup"

jest.mock("../config/email", () => ({ sendEmail: jest.fn().mockResolvedValue(undefined) }))
const api = request(app)
const events = "/api/events"
const plan = `${events}/${planId}`
const radar = "/api/radar/nearby"
let server = http.createServer(app)
let sockets = initializeSocket(server)
const clients: Socket[] = []
const bearer = (user: User, sessionId = "fixture") =>
  "Bearer " +
  generateToken({
    userId: user.userId,
    email: user.email,
    firstName: user.firstName,
    sessionId,
  })
const auth = (user: User) => ({ Authorization: bearer(user) })
let sol: User, luna: User, mar: User

async function connect(user: User, sessionId = "fixture") {
  const socket = io(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, {
    transports: ["websocket"],
    auth: { token: bearer(user, sessionId).slice(7) },
    reconnection: false,
  })
  clients.push(socket)
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", resolve)
    socket.once("connect_error", reject)
  })
  return socket
}
beforeAll(async () => {
  await setup.beforeAll()
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
}, 30000)
beforeEach(async () => {
  jest.replaceProperty(config, "clientUrl", "https://app.example.test")
  await seedRadar.up(sequelize.getQueryInterface())
  ;[sol, luna, mar] = await phase1Fixtures("synthetic-test-password")
})
afterEach(async () => {
  for (const socket of clients.splice(0)) socket.disconnect()
  jest.clearAllMocks()
  jest.restoreAllMocks()
  await setup.afterEach()
})
afterAll(async () => {
  await sockets.close()
  await setup.afterAll()
})

it("serves the Swagger UI contract as JSON for client tooling", async () => {
  const { body } = await api.get("/api/openapi.json").expect("Content-Type", /json/).expect(200)
  expect(body).toEqual(swaggerSpec)
  const schemas = body.components.schemas
  expect(schemas.RadarUser.properties).not.toHaveProperty("expiresAt")
  expect(schemas.Signal.properties.expiresAt.format).toBe("date-time")
  const location = body.paths["/api/users/location"].patch.requestBody.content["application/json"].schema
  expect(location.properties.activateRadar).toMatchObject({ type: "boolean", default: false })
  expect(location.required).toEqual(["latitude", "longitude"])
  expect(body.components.schemas.Event.properties).not.toHaveProperty("whatsappGroupUrl")
  expect(body.components.schemas.CreateEvent.properties.whatsappGroupUrl.writeOnly).toBe(true)
})

it("filters local sessions and access before paging, resolves public detail without identity", async () => {
  const page = await api.get(events).query({ city: "santa fe", zone: "costanera", limit: 1 }).expect(200)
  expect(page.body.count).toBe(50)
  const last = (await api.get(events).query({ page: 50, limit: 1 })).body.rows[0]
  await api.get(`${events}/${last.eventId}`).expect(200)
  await api.get(plan).set("Authorization", "Bearer broken").expect(401)
  const detail = (await api.get(plan).expect(200)).body
  expect(detail).toMatchObject({
    eventType: "plan",
    participantCount: 1,
    availability: "open",
    spotsLeft: 1,
    hasWhatsAppGroup: true,
    Organizer: { displayName: "Sol" },
  })
  expect(JSON.stringify(detail)).not.toMatch(
    /userId|chat\.whatsapp|myParticipation|whatsappGroupUrl|importSnapshot|externalId/
  )
  expect((await api.get(events).query({ availability: "open" })).body.count).toBe(1)
  await api.get(events).query({ scope: "joined" }).expect(401)
  const recurring = await Event.findOne({ where: { scheduleType: "specific" }, rejectOnEmpty: true })
  const day = new Date(Date.now() + 36 * 3600000).toISOString().slice(0, 10)
  const gap = await api.get(events).query({ day }).expect(200)
  expect(gap.text).not.toContain(recurring.eventId)
  for (const where of [{ isPublic: false }, { publicationStatus: "cancelled" as const }]) {
    const hidden = await Event.findOne({ where, rejectOnEmpty: true })
    await api.get(`${events}/${hidden.eventId}`).expect(404)
    await api.get(`${events}/${hidden.eventId}`).set(auth(mar)).expect(404)
  }
})

it("serializes the last seat, idempotent retries, group access and cancellation", async () => {
  const join = (user: User) => api.post(plan + "/join").set(auth(user))
  const leave = (user: User) => api.delete(plan + "/join").set(auth(user))
  const group = (user: User) => api.get(plan + "/whatsapp").set(auth(user))
  const observer = await connect(mar)
  const invalidation = new Promise<unknown[]>((resolve) => observer.once("events:changed", (...args) => resolve(args)))
  const responses = await Promise.all([join(luna), join(mar)])
  expect(await invalidation).toEqual([])
  expect(responses.map((r) => r.status).sort()).toEqual([200, 409])
  expect(responses.find((r) => r.status === 409)?.body.code).toBe("PLAN_FULL")
  const [winner, other] = responses[0].status === 200 ? [luna, mar] : [mar, luna]
  expect((await join(winner)).body).toMatchObject({
    participantCount: 2,
    myParticipation: "joined",
    availability: "full",
  })
  expect((await api.get(events).query({ scope: "joined" }).set(auth(winner))).body.count).toBe(1)
  await api.get(plan + "/whatsapp").expect(401)
  await group(other).expect(403)
  const secret = await group(winner).expect(200)
  expect(secret.headers["cache-control"]).toContain("no-store")
  expect(secret.body.url).toMatch(/^https:\/\/chat\.whatsapp\.com\//)
  await api
    .get(plan + "/participants")
    .set(auth(other))
    .expect(403)
  const members = await api
    .get(plan + "/participants")
    .set(auth(winner))
    .expect(200)
  expect(Object.keys(members.body[0]).sort()).toEqual(["displayName", "photoUrl"])
  await leave(sol).expect(403)
  await leave(winner).expect(200)
  await leave(winner).expect(200)
  await group(winner).expect(403)
  await join(other).expect(200)
  const edit = (body: object) => api.put(plan).set(auth(sol)).send(body)
  await edit({ eventType: "event" }).expect(422)
  expect((await edit({ maxAttendees: 1 })).body.code).toBe("CAPACITY_BELOW_CONFIRMED")
  await edit({ whatsappGroupUrl: null }).expect(200)
  await group(sol).expect(404)
  const updated = await edit({ whatsappGroupUrl: secret.body.url }).expect(200)
  expect(updated.text).not.toContain(secret.body.url)
  await api
    .post(plan + "/cancel")
    .set(auth(other))
    .expect(403)
  await api
    .post(plan + "/cancel")
    .set(auth(sol))
    .expect(200)
  await group(other).expect(404)
  await api.get(plan).expect(404)
  expect((await join(winner)).body.code).toBe("PLAN_CLOSED")
  expect(await Notification.count({ where: { type: NotificationType.PLAN_CANCELLED } })).toBe(1)
})

it("replaces a plan cover without exposing its storage ID or invitation", async () => {
  const cover = { secureUrl: "https://res.cloudinary.com/radar/plan.png", publicId: "plan-cover" }
  jest.spyOn(cloudinary, "uploadEventCover").mockResolvedValue(cover)
  const remove = jest.spyOn(cloudinary, "deleteEventCover").mockResolvedValue(undefined)
  await api
    .put(plan)
    .set(auth(sol))
    .field("event", "{}")
    .attach("image", Buffer.from("89504e470d0a1a0a", "hex"), "cover.png")
    .expect(200)
  const { body } = await api.get(plan).expect(200)
  expect(body).toMatchObject({ imageUrl: cover.secureUrl, imageAuthorized: true, hasWhatsAppGroup: true })
  expect(JSON.stringify(body)).not.toMatch(/coverCloudinaryPublicId|chat\.whatsapp|whatsappGroupUrl/)
  await api.put(plan).set(auth(sol)).send({ imageUrl: null }).expect(200)
  expect(remove).toHaveBeenCalledWith(cover.publicId, planId)
  expect((await Event.unscoped().findByPk(planId))?.coverCloudinaryPublicId).toBeNull()
})

it("protects free creation and validates private invitation writes", async () => {
  const create = (extra: object = {}) =>
    api
      .post(events)
      .set(auth(mar))
      .send({
        title: "Paseo",
        eventType: "plan",
        maxAttendees: 2,
        location: "Plaza",
        latitude: -31,
        longitude: -60,
        startDate: new Date(),
        endDate: new Date(Date.now() + 100000),
        ...extra,
      })
  for (const whatsappGroupUrl of [
    "http://chat.whatsapp.com/abc",
    "https://chat.whatsapp.com/a?redirect=foo",
    "https://x@chat.whatsapp.com/abcdefghijk",
    "https://chat.whatsapp.com.evil.test/abcdefghijk",
  ]) {
    await create({ whatsappGroupUrl }).expect(422)
  }
  await create({ maxAttendees: 1 }).expect(422)
  const results = await Promise.all([create(), create()])
  expect(results.find((r) => r.status === 409)?.body.code).toBe("ACTIVE_PLAN_LIMIT")
  expect(results.find((r) => r.status === 201)?.body).toMatchObject({
    participantCount: 1,
    myParticipation: "organizer",
  })
  await create({ eventType: "event" }).expect(201)
  const url = `${events}/${results.find((r) => r.status === 201)!.body.eventId}`
  const changes = await Promise.all([api.post(url + "/join").set(auth(sol)), api.post(url + "/cancel").set(auth(mar))])
  expect([200, 409]).toContain(changes[0].status)
  expect(changes[1].status).toBe(200)
  await api.get(url).expect(404)
})

it("limits reports and restricts review to verified moderators", async () => {
  for (let i = 0; i < 6; i++)
    await api
      .post(plan + "/report")
      .set(auth(mar))
      .send({ reason: "Datos erróneos" })
      .expect(i < 5 ? 204 : 429)
  await api
    .get(events + "/reports")
    .set(auth(sol))
    .expect(403)
  jest.spyOn(config, "eventAdminUserIds", "get").mockReturnValue([sol.userId])
  const reports = await api
    .get(events + "/reports")
    .set(auth(sol))
    .expect(200)
  await api
    .patch(events + "/reports/" + reports.body[0].reportId)
    .set(auth(sol))
    .expect(200)
})

it("ranks 27 markers without precise personal coordinates and keeps the event coordinates public", async () => {
  const read = async () => (await api.get(radar).query(center).set(auth(sol)).expect(200)).body.data
  const scan = await read()
  expect(scan.total).toBe(27)
  expect(scan.signals).toHaveLength(1)
  expect(scan.signals[0].rank).toBe(scan.users.find((u: User) => u.userId === luna.userId).rank)
  expect(JSON.stringify([scan.users, scan.signals])).not.toMatch(/latitude|longitude|"distance"|azimuth|meters/i)
  expect(JSON.stringify(scan)).not.toContain("chat.whatsapp")
  const ranks = [...scan.users, ...scan.events].map((item) => item.rank).sort((a, b) => a - b)
  expect(ranks).toEqual(Array.from({ length: 27 }, (_, i) => i + 1))
  expect([0, 10, 20].map((n) => ranks.slice(n, n + 10).length)).toEqual([10, 10, 7])
  expect(proximity(0, 1).sector).toBeNull()
  expect([0, 1, 2, 3].map((i) => proximity(100, (i * Math.PI) / 2).sector)).toEqual(["N", "E", "S", "W"])
  expect(scan.events[0]).toMatchObject({
    latitude: expect.anything(),
    longitude: expect.anything(),
    distance: expect.any(Number),
  })
})

it("allows simultaneous replies to each other's signals without a foreign key deadlock", async () => {
  const fromSol = await Signal.create({ senderId: sol.userId, note: "Hola" })
  const fromLuna = await Signal.findOne({ where: { senderId: luna.userId }, rejectOnEmpty: true })
  const reply = (sender: User, signal: Signal) =>
    api
      .post("/api/messages")
      .set(auth(sender))
      .send({
        receiverId: signal.senderId,
        signalId: signal.get("signalId"),
        content: "Respuesta",
      })

  // Both transactions must own their sender lock before checking the receiver foreign key.
  let release!: () => void
  const ready = new Promise<void>((resolve) => {
    release = resolve
  })
  let waiting = 0
  Message.addHook("beforeCreate", "crossedReplies", async () => {
    if (++waiting === 2) release()
    await ready
  })
  try {
    const responses = await Promise.all([reply(sol, fromLuna), reply(luna, fromSol)])
    expect(responses.map((r) => r.status)).toEqual([201, 201])
    expect(await Notification.count({ where: { type: NotificationType.SIGNAL_REPLY } })).toBe(2)
  } finally {
    release()
    Message.removeHook("beforeCreate", "crossedReplies")
  }
})

it("keeps the per-sender reply limit atomic when two requests compete for the last slot", async () => {
  const signal = await Signal.findOne({ where: { senderId: luna.userId }, rejectOnEmpty: true })
  const data = { receiverId: luna.userId, signalId: signal.get("signalId") as string, content: "Hola" }
  await Message.bulkCreate(Array.from({ length: 9 }, () => ({ ...data, senderId: sol.userId, isRead: false })))
  const reply = () => api.post("/api/messages").set(auth(sol)).send(data)
  const responses = await Promise.all([reply(), reply()])
  expect(responses.map((r) => r.status).sort()).toEqual([201, 429])
  expect(await Message.count()).toBe(10)
})

it("checks quoted replies over HTTP and real sockets, including pending connections", async () => {
  const live = await sequelize.query<{ id: string }>("SELECT signal_id AS id FROM signals WHERE sender_id=$1", {
    bind: [luna.userId],
    type: QueryTypes.SELECT,
  })
  const data = { signalId: live[0].id, receiverId: luna.userId, content: "Hola" }
  const send = (payload: object) => api.post("/api/messages").set(auth(sol)).send(payload)
  await send({ ...data, receiverId: mar.userId }).expect(403)
  await api.post("/api/messages").set(auth(luna)).send(data).expect(400)
  const old = await sequelize.query<{ id: string }>("SELECT signal_id AS id FROM signals WHERE sender_id=$1", {
    bind: [mar.userId],
    type: QueryTypes.SELECT,
  })
  await send({ ...data, receiverId: mar.userId, signalId: old[0].id }).expect(404)
  const invite = () => api.post("/api/connections").set(auth(sol)).send({ receiverId: luna.userId })
  const invitations = await Promise.all([invite(), invite()])
  expect(invitations.filter((r) => r.status === 201)).toHaveLength(1)
  const socket = await connect(sol)
  const reply = await socket.timeout(3000).emitWithAck("send-message", data)
  expect(reply).toMatchObject({ success: true, data: { Signal: { signalId: data.signalId } } })
  expect(await Message.count()).toBe(1)
  expect(await Notification.count({ where: { type: NotificationType.SIGNAL_REPLY } })).toBe(1)
  expect(await Notification.count()).toBe(2)
  await api.patch("/api/users/visibility").set(auth(luna)).send({ isVisible: false }).expect(200)
  expect(await socket.timeout(3000).emitWithAck("send-message", data)).toMatchObject({ success: false })
  await send({ receiverId: luna.userId, content: "Chat" }).expect(201)
})

const scan = async (observer: User = sol) =>
  (await request(server).get(radar).query(center).set(auth(observer)).expect(200)).body.data

async function compareTransports(observer: Socket) {
  const httpResult = await scan()
  const response = new Promise<unknown>((resolve) => observer.once("nearby:update", resolve))
  observer.emit("nearby:fetch", { lat: center.latitude, lng: center.longitude, radius: center.radius })
  const socketResult = await response
  expect(socketResult).toEqual(httpResult)
  expect(JSON.stringify([httpResult.users, httpResult.signals])).not.toMatch(
    /latitude|longitude|"distance"|azimuth|meters|lastSeenAt|googleId|firstName|lastName|email|sessionVersion|passwordHash/i
  )
  return httpResult
}

it("retains one position across tabs, logout, inactivity and a server restart, but expires signals at 24h", async () => {
  const tab = await connect(luna)
  const phone = await connect(luna, "phone")
  let observer = await connect(sol)
  for (const device of [tab, phone]) {
    expect(await device.timeout(3000).emitWithAck("update-location", center)).toBe(true)
  }
  tab.disconnect()
  await api.delete("/api/users/location").set(auth(luna)).expect(204)
  const disconnected = new Promise<void>((resolve) => phone.once("disconnect", () => resolve()))
  await api.post("/api/auth/logout").set("Authorization", bearer(luna, "phone")).expect(204)
  await disconnected
  for (const age of ["6 minutes", "24 hours", "30 days"]) {
    await sequelize.query(
      "UPDATE users SET last_seen_at=now()-$2::interval, updated_at=now()-$2::interval WHERE user_id=$1",
      { bind: [luna.userId, age] }
    )
    await sequelize.query("UPDATE signals SET created_at=now()-$2::interval WHERE sender_id=$1", {
      bind: [luna.userId, age],
    })
    if (age === "30 days") {
      await sockets.close()
      server = http.createServer(app)
      sockets = initializeSocket(server)
      server.listen(0, "127.0.0.1")
      await once(server, "listening")
      observer = await connect(sol)
    }
    const result = await compareTransports(observer)
    expect(result.users.filter((u: User) => u.userId === luna.userId)).toHaveLength(1)
    expect(result.users[0]).not.toHaveProperty("expiresAt")
    const signal = await Signal.findOne({ where: { senderId: luna.userId }, rejectOnEmpty: true })
    const url = "/api/signals/" + signal.get("signalId")
    if (age === "6 minutes") {
      const expiry = new Date(signal.createdAt.getTime() + 86400000).toISOString()
      expect(result.signals).toHaveLength(1)
      expect(result.signals[0].expiresAt).toBe(expiry)
      const detail = await api.get(url).set(auth(sol)).expect(200)
      expect(detail.body.expiresAt).toBe(expiry)
      expect(detail.text).not.toMatch(/latitude|longitude|lastSeenAt|googleId|email|firstName/i)
      await api
        .post(url + "/views")
        .set(auth(sol))
        .send({ openingId: planId })
        .expect(200)
      await api
        .post("/api/messages")
        .set(auth(sol))
        .send({ receiverId: luna.userId, signalId: signal.get("signalId"), content: "Hola" })
        .expect(201)
    } else {
      expect(result.signals).toEqual([])
      await api.get(url).set(auth(sol)).expect(404)
      await api.get(url).set(auth(luna)).expect(404)
      await api
        .post(url + "/views")
        .set(auth(sol))
        .send({ openingId: planId })
        .expect(404)
      await api
        .post("/api/messages")
        .set(auth(sol))
        .send({ receiverId: luna.userId, signalId: signal.get("signalId"), content: "Hola" })
        .expect(404)
    }
  }
  await api.patch("/api/users/location").set(auth(luna)).send({ latitude: 0, longitude: 0 }).expect(200)
  expect((await compareTransports(observer)).users.map((u: User) => u.userId)).toEqual([mar.userId])
}, 15000)

it("hides on all devices and rejects delayed updates, including activation, until explicitly made visible", async () => {
  const a = await connect(luna)
  const b = await connect(luna, "other")
  const observer = await connect(sol)
  const invalidations = [a, b, observer].map(
    (socket) => new Promise<unknown[]>((resolve) => socket.once("radar:changed", (...args) => resolve(args)))
  )
  const original = (await luna.reload()).lastLatitude
  await api.patch("/api/users/visibility").set(auth(luna)).send({ isVisible: false }).expect(200)
  expect(await Promise.all(invalidations)).toEqual([[], [], []])
  for (const payload of [center, { ...center, activateRadar: true }]) {
    expect(await b.timeout(3000).emitWithAck("update-location", payload)).toBe(false)
    await api.patch("/api/users/location").set(auth(luna)).send(payload).expect(403)
  }
  await api
    .patch("/api/profile")
    .set(auth(luna))
    .send({ User: { displayName: "Luna", invisibleMode: false } })
    .expect(200)
  expect(await luna.reload()).toMatchObject({ invisibleMode: true, isVisible: false, lastLatitude: original })
  const hidden = await compareTransports(observer)
  expect(hidden.users.map((u: User) => u.userId)).toEqual([mar.userId])
  expect(hidden.signals).toEqual([])
  expect((await scan(luna)).users).toEqual([])
  await api.patch("/api/users/visibility").set(auth(luna)).send({ isVisible: true }).expect(200)
  expect((await compareTransports(observer)).signals).toHaveLength(1)
})

it("never substitutes an event search origin for missing or invalid account positions", async () => {
  for (const [lastLatitude, lastLongitude] of [
    [null, 0],
    [0, null],
    [91, 0],
    [0, -181],
  ]) {
    await sol.update({ lastLatitude, lastLongitude })
    const result = await scan()
    expect(result.users).toEqual([])
    expect(result.signals).toEqual([])
    expect(result.events.length).toBeGreaterThan(0)
    expect((await scan(luna)).users.map((u: User) => u.userId)).toEqual([mar.userId])
  }
  await api.post("/api/signals/send").set(auth(sol)).send({ note: "Hola" }).expect(403)
})

it("uses a stable order for tied positions and applies blocks to discovery, detail and replies", async () => {
  await mar.update({ lastLatitude: luna.lastLatitude, lastLongitude: luna.lastLongitude })
  const tied = await scan()
  expect(tied.users.map((u: User) => u.userId)).toEqual([luna.userId, mar.userId].sort())
  expect(tied.users[0].rank).toBeLessThan(tied.users[1].rank)
  const signalId = tied.signals[0].signalId
  await sequelize.query(
    "INSERT INTO connections(connection_id,sender_id,receiver_id,status,created_at,updated_at) VALUES($1,$2,$3,'blocked',now(),now())",
    { bind: [planId, luna.userId, sol.userId] }
  )
  expect((await scan()).signals).toEqual([])
  expect((await scan()).users.map((u: User) => u.userId)).toEqual([mar.userId])
  expect((await scan(luna)).users.map((u: User) => u.userId)).toEqual([mar.userId])
  await api
    .get("/api/signals/" + signalId)
    .set(auth(sol))
    .expect(404)
  await api
    .post("/api/messages")
    .set(auth(sol))
    .send({ receiverId: luna.userId, signalId, content: "Hola" })
    .expect(404)
})

it("requires an explicit valid activation after confirming a username, even with historical coordinates", async () => {
  await luna.update({
    displayName: null,
    isVisible: false,
    onboardingCompletedAt: null,
    lastLatitude: 0,
    lastLongitude: 0,
  })
  const location = (body: object) => api.patch("/api/users/location").set(auth(luna)).send(body)
  const activate = { ...center, activateRadar: true }
  await location(activate).expect(422)
  const profile = (displayName: string) => api.patch("/api/profile").set(auth(luna)).send({ User: { displayName } })
  await profile("   ").expect(422)
  await profile("x".repeat(51)).expect(422)
  await profile("  " + luna.username + "  ").expect(200)
  const complete = () => api.patch("/api/users/onboarding/complete").set(auth(luna)).expect(200)
  const first = await complete()
  expect((await complete()).body).toEqual(first.body)
  const owner = {
    username: luna.username,
    displayName: luna.username,
    onboardingCompletedAt: first.body.data.onboardingCompletedAt,
    isVisible: false,
    invisibleMode: false,
  }
  const read = async () => (await api.get("/api/profile").set(auth(luna)).expect(200)).body.data.User
  expect(await read()).toMatchObject(owner)
  const login = await api
    .post("/api/auth/login")
    .send({ email: luna.email, password: "synthetic-test-password" })
    .expect(200)
  expect(login.body.data.user).toMatchObject(owner)
  await location(center).expect(403)
  for (const payload of [
    { latitude: 0, activateRadar: true },
    { ...activate, longitude: 181 },
    { ...activate, activateRadar: "true" },
  ]) {
    await location(payload).expect(422)
  }
  expect((await scan(luna)).users).toEqual([])
  expect(Number((await luna.reload()).lastLatitude)).toBe(0)
  expect(luna.isVisible).toBe(false)
  await location(activate).expect(200)
  expect(await read()).toMatchObject({ ...owner, isVisible: true })
  expect((await scan()).signals).toHaveLength(1)
  await profile("Nuevo").expect(200)
  expect(await read()).toMatchObject({ isVisible: true, displayName: "Nuevo" })
})

it("supports explicit socket activation and serializes the Free signal quota", async () => {
  await sol.update({ isVisible: false, lastLatitude: null, lastLongitude: null })
  const socket = await connect(sol)
  for (const position of [center, { ...center, latitude: 91, activateRadar: true }]) {
    expect(await socket.timeout(3000).emitWithAck("update-location", position)).toBe(false)
  }
  expect(await socket.timeout(3000).emitWithAck("update-location", { ...center, activateRadar: true })).toBe(true)
  const send = () => api.post("/api/signals/send").set(auth(sol)).send({ note: "Hola" })
  const responses = await Promise.all([send(), send()])
  expect(responses.map((r) => r.status).sort()).toEqual([201, 429])
  const signal = responses.find((r) => r.status === 201)!.body
  expect(Date.parse(signal.expiresAt) - Date.parse(signal.createdAt)).toBe(86400000)
})

it("migrates existing accounts without copying temporary fixes or changing visibility and credentials", async () => {
  const db = sequelize.getQueryInterface()
  await persistentRadar.down(db)
  await luna.update({ invisibleMode: true, isVisible: false, sessionVersion: 7 })
  const accounts = async () => sequelize.query("SELECT * FROM users ORDER BY user_id", { type: QueryTypes.SELECT })
  const before = await accounts()
  await sequelize.query(
    "INSERT INTO radar_presence(user_id,session_id,channel,latitude,longitude) VALUES ($1,'old','http',0,0)",
    { bind: [sol.userId] }
  )
  await persistentRadar.up(db)
  expect(await accounts()).toEqual(before)
  expect((await scan()).users.map((u: User) => u.userId)).toEqual([mar.userId])
})

it.each(["es", "en"])(
  "consumes a %s reset once, revokes JWT and sockets, preserves verification",
  async (lang) => {
    const account = lang === "es" ? sol : luna
    const socket = await connect(account)
    const forgot = (email: string) => api.post("/api/auth/forgot-password").send({ email }).expect(200)
    const reset = (token: string) => api.post("/api/auth/reset-password").send({ token, newPassword: "nuevo-seguro" })
    const token = () =>
      jest
        .mocked(sendEmail)
        .mock.calls.slice(-1)[0][0]
        .html.match(new RegExp(`/${lang}/reset-password#token=([a-f0-9]{64})`))![1]
    const unknown = await forgot("missing@example.test")
    expect((await forgot(account.email)).body).toEqual(unknown.body)
    const first = token()
    await forgot(account.email)
    await reset(first).expect(400)
    const second = token()
    await sequelize.query("UPDATE password_resets SET expires_at=now()-interval '1 second'")
    await expirePasswordResets()
    expect(await sequelize.query("SELECT * FROM password_resets", { type: QueryTypes.SELECT })).toEqual([])
    await reset(second).expect(400)
    await forgot(account.email)
    const last = token()
    const disconnected = new Promise<void>((resolve) => socket.once("disconnect", () => resolve()))
    const result = await Promise.all([reset(last), reset(last)])
    expect(result.map((r) => r.status).sort()).toEqual([200, 400])
    await disconnected
    expect(sendEmail).toHaveBeenCalledTimes(4)
    await api.get("/api/users").set(auth(account)).expect(401)
    await api
      .patch("/api/users/location")
      .set(auth(account))
      .send({ ...center, activateRadar: true })
      .expect(401)
    const observer = account === sol ? luna : sol
    expect((await scan(observer)).users.map((u: User) => u.userId)).toContain(account.userId)
    const login = await api.post("/api/auth/login").send({ email: account.email, password: "nuevo-seguro" }).expect(200)
    await api
      .get("/api/users")
      .set("Authorization", "Bearer " + login.body.data.token)
      .expect(200)
  },
  15000
)

it("persists onboarding independently of location, locale and email", async () => {
  const data = { firstName: "Ana", lastName: "Prueba", password: "sintetica", email: "ana@example.test" }
  const user = await api.post("/api/auth/register").send(data).expect(201)
  const header = { Authorization: "Bearer " + user.body.data.token }
  const complete = () => api.patch("/api/users/onboarding/complete").set(header)
  await complete().expect(422)
  await api.patch("/api/users").set(header).send({ displayName: "   " }).expect(422)
  await api
    .patch("/api/profile")
    .set(header)
    .send({
      User: { displayName: " Ani ", invisibleMode: true },
      Profile: { language: "en", interests: ["Música", "music", "custom"] },
    })
    .expect(200)
  const first = await complete().expect(200)
  const login = await api.post("/api/auth/login").send(data).expect(200)
  expect(login.body.data.user).toMatchObject({
    displayName: "Ani",
    invisibleMode: true,
    isVisible: false,
    onboardingCompletedAt: first.body.data.onboardingCompletedAt,
    Profile: { language: "en", interests: ["music", "custom"] },
  })
})

it("serializes overlapping import triggers and retains last success on a partial run", async () => {
  const source = { id: "test-agenda", list: async () => ({ events: [], warnings: [] }) }
  await sequelize.transaction(async (transaction) => {
    await sequelize.query("SELECT pg_advisory_xact_lock(805,1)", { transaction })
    expect(await runStoredImport([source])).toEqual({ skipped: "already_running" })
  })
  expect(await runStoredImport([source])).toMatchObject({ sources: [{ lastSuccessAt: expect.any(Date) }] })
  expect(
    await runStoredImport([
      {
        ...source,
        list: async () => {
          throw Error("offline")
        },
      },
    ])
  ).toMatchObject({ sources: [{ sourceErrors: 1, lastSuccessAt: expect.any(Date) }] })
  expect((await api.get(plan)).body.participantCount).toBe(1)
})

it("checks capacity under a concurrent edit and denies expired joins", async () => {
  const edit = (maxAttendees: number) => api.put(plan).set(auth(sol)).send({ maxAttendees })
  const join = (user: User) => api.post(plan + "/join").set(auth(user))
  await edit(3).expect(200)
  await join(luna).expect(200)
  const [resize, enter] = await Promise.all([edit(2), join(mar)])
  expect([resize.status, enter.status].sort()).toEqual([200, 409])
  const result = (await api.get(plan)).body
  expect(result.participantCount).toEqual(result.maxAttendees)
  await Event.update(
    { startDate: new Date(Date.now() - 20000), endDate: new Date(Date.now() - 10000) },
    { where: { eventId: planId } }
  )
  await api.get(plan).expect(200)
  expect((await join(mar)).body.code).toBe("PLAN_CLOSED")
  await api
    .get(plan + "/whatsapp")
    .set(auth(sol))
    .expect(409)
})

it("disconnects only the logged out session and keeps the account discoverable", async () => {
  const socket = await connect(sol)
  const other = await connect(sol, "phone")
  const disconnected = new Promise<void>((resolve) => socket.once("disconnect", () => resolve()))
  await api.post("/api/auth/logout").set(auth(sol)).expect(204)
  await disconnected
  expect(other.connected).toBe(true)
  expect((await scan(luna)).users.map((u: User) => u.userId)).toContain(sol.userId)
})

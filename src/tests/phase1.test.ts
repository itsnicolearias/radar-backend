import { NotificationType } from "../interfaces/notification.interface"
import http from "node:http"
import { once } from "node:events"
import type { AddressInfo } from "node:net"
import { setTimeout as delay } from "node:timers/promises"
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
const server = http.createServer(app)
const sockets = initializeSocket(server)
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

it("ranks 27 markers without precise personal coordinates and excludes stale sessions", async () => {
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
  await sequelize.query("UPDATE radar_presence SET renewed_at=now()-interval '1 hour' WHERE user_id=$1", {
    bind: [luna.userId],
  })
  expect((await read()).signals).toHaveLength(0)
  await api.delete("/api/users/location").set(auth(sol)).expect(204)
  expect((await read()).users).toEqual([])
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

it("keeps one tab live after another disconnects and removes the last tab", async () => {
  const a = await connect(sol, "tabs"),
    b = await connect(sol, "tabs")
  for (const socket of [a, b]) expect(await socket.timeout(3000).emitWithAck("update-location", center)).toBe(true)
  const check = async () =>
    (await api.get(radar).query(center).set("Authorization", bearer(sol, "tabs"))).body.data.users.length
  a.disconnect()
  await delay(60)
  expect(await check()).toBe(2)
  b.disconnect()
  for (let i = 0; i < 30 && (await check()); i++) await delay(20)
  expect(await check()).toBe(0)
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
    await reset(second).expect(400)
    await forgot(account.email)
    const last = token()
    const disconnected = new Promise<void>((resolve) => socket.once("disconnect", () => resolve()))
    const result = await Promise.all([reset(last), reset(last)])
    expect(result.map((r) => r.status).sort()).toEqual([200, 400])
    await disconnected
    expect(sendEmail).toHaveBeenCalledTimes(4)
    await api.get("/api/users").set(auth(account)).expect(401)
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

it("revokes only the logged out session and never uses a saved location as permission", async () => {
  const socket = await connect(sol)
  await api.patch("/api/users/location").set("Authorization", bearer(sol, "phone")).send(center).expect(200)
  const disconnected = new Promise<void>((resolve) => socket.once("disconnect", () => resolve()))
  await api.post("/api/auth/logout").set(auth(sol)).expect(204)
  await disconnected
  await sol.update({ lastLatitude: center.latitude, lastLongitude: center.longitude })
  expect((await api.get(radar).set(auth(sol)).query(center)).body.data.users).toEqual([])
  expect((await api.get(radar).set("Authorization", bearer(sol, "phone")).query(center)).body.data.users).toHaveLength(
    2
  )
})

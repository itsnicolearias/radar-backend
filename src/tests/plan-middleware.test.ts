import request from "supertest"
import app from "../app"
import { Signal, Subscription, SubscriptionPlan, User } from "../models"
import eventService from "../services/event.service"
import signalService from "../services/signal.service"
import { planPermissions } from "../services/subscription-access.service"
import { generateToken } from "../utils/jwt"
import * as setup from "./setup"

const api = request(app)
const path = "/api/signals/send"
let user: User
let auth: { Authorization: string }
let plan: SubscriptionPlan

beforeAll(setup.beforeAll, 30000)
afterAll(setup.afterAll)
beforeEach(async () => {
  plan = await SubscriptionPlan.findOne({ where: { name: "Free" }, rejectOnEmpty: true })
  await plan.update({ isActive: true, features: { signalLimit: 1, canCreateEvents: true } })
  user = await User.create({
    firstName: "Test",
    lastName: "User",
    email: "plan@example.test",
    passwordHash: "unused",
    isVisible: true,
    invisibleMode: false,
    isVerified: true,
    displayName: "Sol",
    lastLatitude: 0,
    lastLongitude: 0,
  })
  auth = {
    Authorization: "Bearer " + generateToken({ userId: user.userId, email: user.email, firstName: user.firstName }),
  }
})

afterEach(async () => {
  jest.restoreAllMocks()
  await setup.afterEach()
})

const subscribe = () =>
  Subscription.create({
    userId: user.userId,
    planId: plan.subscriptionPlanId,
    status: "active",
    startDate: new Date(Date.now() - 60000),
    endDate: new Date(Date.now() + 3600000),
  })
const send = () => api.post(path).set(auth).send({ note: "Hola" })

it("rejects inactive or missing access before reaching the signal service", async () => {
  const create = jest.spyOn(signalService, "createSignal")
  await api.post(path).send({}).expect(401)
  await send().expect(403)
  const sub = await subscribe()
  await sub.update({ status: "cancelled" })
  await send().expect(403)
  await sub.update({ status: "active", endDate: new Date(Date.now() - 1000) })
  await send().expect(403)
  await sub.update({ startDate: new Date(Date.now() + 60000), endDate: new Date(Date.now() + 3600000) })
  await send().expect(403)
  await sub.update({ startDate: new Date(Date.now() - 60000) })
  await plan.update({ isActive: false })
  await send().expect(403)
  await plan.update({ isActive: true, features: { signalLimit: 0 } })
  await send().expect(403)
  expect(create).not.toHaveBeenCalled()
  expect(await Signal.count()).toBe(0)
})

it("enforces the configured rolling quota under concurrency and accepts an explicit unlimited plan", async () => {
  await subscribe()
  await plan.update({ features: { signalLimit: 2 } })
  await Signal.create({ senderId: user.userId, createdAt: new Date(Date.now() - 25 * 3600000) })
  await send().expect(201)
  const replies = await Promise.all([send(), send()])
  expect(replies.map((r) => r.status).sort()).toEqual([201, 429])
  expect(await Signal.count()).toBe(3)
  await plan.update({ features: { signalLimit: null } })
  await send().expect(201)
  await send().expect(201)
})

it("keeps meetup quotas separate from ordinary event authorization", async () => {
  const create = jest.spyOn(eventService, "create")
  const publish = (eventType: string) =>
    api
      .post("/api/events")
      .set(auth)
      .send({
        eventType,
        title: "Paseo",
        maxAttendees: 3,
        location: "Plaza",
        latitude: -31.623,
        longitude: -60.677,
        startDate: new Date(),
        endDate: new Date(Date.now() + 3600000),
      })
  await subscribe()
  await plan.update({ features: { canCreateEvents: false } })
  await publish("event").expect(403)
  expect(create).not.toHaveBeenCalled()
  await publish("plan").expect(201)
  await publish("plan").expect(409)
  await plan.update({ features: { canCreateEvents: true } })
  await publish("event").expect(201)
})

it("checks optional features explicitly and handles legacy and malformed limits safely", () => {
  const custom = (features: Record<string, unknown>) => ({ name: "Custom", price: 20, features })
  expect(planPermissions.signal(custom({}))).toBe(1)
  expect(() => planPermissions.signal(custom({ signalLimit: "unlimited" }))).toThrow()
  expect(() => planPermissions.advancedFilters(custom({}))).toThrow()
  expect(() => planPermissions.advancedFilters(custom({ advancedFilters: true }))).not.toThrow()
  expect(() => planPermissions.extendedRadius(custom({ filterRangeKm: 10 }))).toThrow()
  expect(() => planPermissions.extendedRadius(custom({ filterRangeKm: 30 }))).not.toThrow()
})

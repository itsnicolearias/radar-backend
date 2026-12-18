import { generateKeyPairSync, randomUUID } from "node:crypto"
import bcrypt from "bcrypt"
import { OAuth2Client } from "google-auth-library"
import jwt from "jsonwebtoken"
import type { Client } from "pg"
import { DataTypes, QueryTypes } from "sequelize"
import request from "supertest"
import app from "../app"
import { config } from "../config/config"
import { RADAR_EVENT_OWNER_EMAIL } from "../constants/account.constants"
import { googleAuthLimiter } from "../middlewares/rateLimit.middleware"
import users from "../migrations/20250124000001-create-users-table"
import connections from "../migrations/20250124000003-create-connections-table"
import messages from "../migrations/20250124000004-create-messages-table"
import accountTypes from "../migrations/20261208121000-add-user-account-type"
import discovery from "../migrations/20261210120000-add-radar-discovery-preferences"
import migration from "../migrations/20261216120000-add-google-auth"
import { Profile, sequelize, Subscription, SubscriptionPlan, User } from "../models"
import { sendVerificationEmail } from "../services/email.service"
import { generateToken, verifyToken } from "../utils/jwt"

jest.mock("../services/email.service", () => ({ sendVerificationEmail: jest.fn() }))

const schema = `google_auth_${randomUUID().replace(/-/g, "")}`
const db = sequelize.getQueryInterface()
const clientId = "test.apps.googleusercontent.com"
const password = "test-user-password"
const email = "person@gmail.com"
const sub = "google-subject"
const route = "/api/auth/google"
const link = route + "/link"
const key = generateKeyPairSync("rsa", { modulusLength: 2048 })
const cert = key.publicKey.export({ type: "spki", format: "pem" }).toString()

function token(fields: Record<string, unknown> = {}) {
  return jwt.sign({
    sub, email, email_verified: true, aud: clientId, iss: "https://accounts.google.com",
    given_name: "Ada", family_name: "Lovelace", exp: Math.floor(Date.now() / 1000) + 300, ...fields,
  }, key.privateKey, { algorithm: "RS256", keyid: "local" })
}

function google(fields = {}, input = {}) {
  return request(app).post(route).send({ idToken: token(fields), acceptedTerms: true, ...input })
}

function connect(session: string, fields = {}, secret = password) {
  return request(app).post(link).set("Authorization", `Bearer ${session}`).send({ idToken: token(fields), password: secret })
}

const register = (address = email) => request(app).post("/api/auth/register")
  .send({ email: address, password, firstName: "Existing", lastName: "User" })
const login = (address = email) => request(app).post("/api/auth/login").send({ email: address, password })

beforeAll(async () => {
  jest.replaceProperty(config, "googleClientId", clientId)
  // Use the real verifier, substituting only the network fetch of Google's public keys.
  jest.spyOn(OAuth2Client.prototype, "getFederatedSignonCertsAsync").mockResolvedValue({
    certs: { local: cert }, format: "PEM" as const,
  } as Awaited<ReturnType<OAuth2Client["getFederatedSignonCertsAsync"]>>)
  sequelize.addHook("afterConnect", async (client: Client) => {
    await client.query(`SET search_path TO "${schema}", public`)
  })
  await sequelize.query(`CREATE SCHEMA "${schema}"`)
  await users.up(db, DataTypes)
  await sequelize.query(`ALTER TABLE users ADD COLUMN birth_date timestamptz, ADD COLUMN display_name text,
    ADD COLUMN email_verification_token text, ADD COLUMN is_visible boolean NOT NULL DEFAULT false`)
  await accountTypes.up(db)
  await Profile.schema(schema).sync()
  await discovery.up(db)
  await (await import("../migrations/20261214111000-account-presence")).default.up(db)
  await connections.up(db, DataTypes)
  await messages.up(db, DataTypes)
  await SubscriptionPlan.schema(schema).sync()
  await Subscription.schema(schema).sync()
  await SubscriptionPlan.create({ name: "Free", price: 0, features: {}, isActive: true })
  await migration.up(db)
}, 30000)

afterEach(async () => {
  jest.clearAllMocks()
  await googleAuthLimiter.resetKey("127.0.0.1")
  await sequelize.query(`TRUNCATE "${schema}".users CASCADE`)
})

afterAll(async () => {
  jest.restoreAllMocks()
  try {
    await sequelize.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
  } finally {
    await sequelize.close()
  }
})

it("migrates populated tables, refuses legacy duplicates and protects linked identities on rollback", async () => {
  await migration.down(db)
  const id = randomUUID()
  const peer = randomUUID()
  await sequelize.query(`INSERT INTO users (user_id, first_name, last_name, email, password_hash)
    VALUES ($1, 'Old', 'User', 'Person@Gmail.com', $2), ($3, 'Peer', 'User', 'person@gmail.com', $2)`,
  { bind: [id, await bcrypt.hash(password, 4), peer] })
  await expect(migration.up(db)).rejects.toThrow(/duplicate user emails/)
  await sequelize.query("UPDATE users SET email='peer@example.org' WHERE user_id=$1", { bind: [peer] })
  await sequelize.query(`INSERT INTO connections (connection_id,sender_id,receiver_id) VALUES ($1,$2,$3)`,
    { bind: [randomUUID(), id, peer] })
  await sequelize.query(`INSERT INTO messages (message_id,sender_id,receiver_id,content) VALUES ($1,$2,$3,'hello')`,
    { bind: [randomUUID(), peer, id] })
  await Profile.create({ userId: id, bio: "preserved" })
  const plan = await SubscriptionPlan.findOne({ rejectOnEmpty: true })
  await Subscription.create({ userId: id, status: "active", startDate: new Date(), endDate: new Date("2030-01-01"),
    planId: plan.subscriptionPlanId })
  await migration.up(db)
  const result = await login().expect(200)
  expect(result.body.data.user).toMatchObject({ userId: id, email: "Person@Gmail.com", Profile: { bio: "preserved" } })
  await register().expect(400)
  await sequelize.query("UPDATE users SET is_verified=true WHERE user_id=$1", { bind: [id] })
  await connect(result.body.data.token).expect(200)
  await expect(migration.down(db)).rejects.toThrow(/Cannot discard Google identities/)
  expect((await google().expect(200)).body.data.user.userId).toBe(id)
  expect(await sequelize.query(`SELECT m.content FROM connections c JOIN messages m ON m.receiver_id=c.sender_id
    JOIN subscriptions s ON s.user_id=c.sender_id WHERE c.sender_id=$1 AND m.sender_id=c.receiver_id`,
  { bind: [id], type: QueryTypes.SELECT })).toEqual([{ content: "hello" }])
})

it("requires consent and missing names before creating an account or issuing a JWT", async () => {
  const terms = await request(app).post(route).send({ idToken: token() }).expect(422)
  expect(terms.body).toMatchObject({ success: false, code: "TERMS_REQUIRED" })
  expect(terms.body).not.toHaveProperty("data")
  const pending = await google({ family_name: undefined }).expect(422)
  expect(pending.body.code).toBe("REGISTRATION_INCOMPLETE")
  expect(pending.body).not.toHaveProperty("data")
  expect(await User.count()).toBe(0)
  const signup = await google({ family_name: undefined }, { lastName: " Smith ", language: "en" }).expect(201)
  const { user, token: session, isNewUser } = signup.body.data
  expect(isNewUser).toBe(true)
  expect(user).toMatchObject({ firstName: "Ada", lastName: "Smith", email, isVerified: true,
    displayName: null, onboardingCompletedAt: null, isVisible: false, invisibleMode: false,
    radarInvitePending: true, username: expect.stringMatching(/^[a-z]+-\d+$/) })
  expect(verifyToken(session)).toMatchObject({ userId: user.userId, email })
  expect(verifyToken(session)).not.toHaveProperty("googleId")
  expect(await User.unscoped().findByPk(user.userId)).toMatchObject({ googleId: sub, passwordHash: null,
    isVisible: false, invisibleMode: false, emailVerificationToken: null })
  expect((await User.unscoped().findByPk(user.userId))?.toJSON()).not.toHaveProperty("googleId")
  expect(await Profile.findOne()).toMatchObject({ language: "en", showAge: false })
  expect(await Subscription.findOne()).toMatchObject({ userId: user.userId, status: "active" })
  expect(sendVerificationEmail).not.toHaveBeenCalled()
  await login().expect(400)
  const header = { Authorization: `Bearer ${session}` }
  await request(app).patch("/api/profile").set(header).send({ User: { displayName: user.username } }).expect(200)
  await request(app).patch("/api/users/location").set(header).send({ latitude: 0, longitude: 0, activateRadar: true }).expect(200)
  const completed = await request(app).patch("/api/users/onboarding/complete").set(header).expect(200)
  const owner = { username: user.username, displayName: user.username, isVisible: true, invisibleMode: false,
    onboardingCompletedAt: completed.body.data.onboardingCompletedAt }
  const again = await request(app).post(route).send({ idToken: token({ email: "changed@gmail.com" }) }).expect(200)
  expect(again.body.data).toMatchObject({ isNewUser: false, user: { userId: user.userId, email, ...owner } })
  for (const path of ["/api/users", "/api/profile"]) {
    const response = await request(app).get(path).set("Authorization", `Bearer ${session}`).expect(200)
    expect(response.body.data.User ?? response.body.data).toMatchObject(owner)
    expect(response.text).not.toMatch(/google_?id|google-subject|passwordHash|emailVerificationToken/i)
  }
  expect(signup.text + again.text).not.toMatch(/google_?id|google-subject|passwordHash|emailVerificationToken/i)
})

it("trusts verified Workspace and requires Radar email verification for external accounts", async () => {
  const workspace = await google({ email: "person@work.org", hd: "work.org" }).expect(201)
  expect(workspace.body.data.user.isVerified).toBe(true)
  const external = { email: "person@other.org", sub: "external" }
  const result = await google(external).expect(201)
  expect(result.body.data.user.isVerified).toBe(false)
  await google(external).expect(200)
  expect(sendVerificationEmail).toHaveBeenCalledTimes(1)
  const verification = jest.mocked(sendVerificationEmail).mock.calls[0][0]
  expect(verification.to).toBe(external.email)
  await request(app).get(new URL(verification.verificationUrl).pathname).expect(302)
  expect((await google(external).expect(200)).body.data.user.isVerified).toBe(true)
})

it("requires a personal session, password, verified Radar address and exact normalized email to link", async () => {
  const original = await register().expect(201)
  const session = original.body.data.token
  const blocked = await google().expect(409)
  expect(blocked.body.code).toBe("GOOGLE_LINK_REQUIRED")
  expect(blocked.body).not.toHaveProperty("data")
  await request(app).post(link).send({ idToken: token(), password }).expect(401)
  expect((await connect(session).expect(403)).body.code).toBe("EMAIL_VERIFICATION_REQUIRED")
  await request(app).post("/api/auth/resend-verification").send({ email: email.toUpperCase() }).expect(200)
  const verification = jest.mocked(sendVerificationEmail).mock.calls[1][0]
  await request(app).get(new URL(verification.verificationUrl).pathname).expect(302)
  await connect(session, {}, "wrong-password").expect(401)
  await connect(session, { email: "other@gmail.com" }).expect(403)
  expect((await User.unscoped().findOne())?.googleId).toBeNull()
  const race = await Promise.all([connect(session, { email: email.toUpperCase() }), connect(session, { sub: "other" })])
  expect(race.map(r => r.status).sort()).toEqual([200, 409])
  const winner = race[0].status === 200 ? sub : "other"
  const same = await google({ sub: winner }).expect(200)
  expect(same.body.data.user.userId).toBe(original.body.data.user.userId)
  await login(email.toUpperCase()).expect(200)
  expect(await User.count()).toBe(1)
})

it("enforces unique subjects and email under simultaneous registrations", async () => {
  const results = await Promise.all([google(), google(), google({ email: email.toUpperCase() })])
  expect(results.map(r => r.status).sort()).toEqual([200, 200, 201])
  expect(new Set(results.map(r => r.body.data.user.userId)).size).toBe(1)
  const other = await google({ sub: "different", email: email.toUpperCase() }).expect(409)
  expect(other.body.code).toBe("GOOGLE_IDENTITY_CONFLICT")
  expect(await User.count()).toBe(1)
  expect(await Profile.count()).toBe(1)
  expect(await Subscription.count()).toBe(1)
})

it("does not grant access by email when two different subjects race to register", async () => {
  const results = await Promise.all([google(), google({ sub: "second", email: email.toUpperCase() })])
  expect(results.map(r => r.status).sort()).toEqual([201, 409])
  expect(results.find(r => r.status === 409)?.body).not.toHaveProperty("data")
  expect(await User.count()).toBe(1)
  await expect(sequelize.query(`INSERT INTO users (user_id,first_name,last_name,email,password_hash)
    SELECT gen_random_uuid(),first_name,last_name,upper(email),$1 FROM users`,
  { bind: [await bcrypt.hash(password, 4)] })).rejects.toMatchObject({ name: "SequelizeUniqueConstraintError" })
})

it("rejects institutional accounts, the reserved email and personal accounts without credentials", async () => {
  const institution = await User.create({ accountType: "institutional", firstName: "Radar", lastName: "Org",
    email, isVerified: false, passwordHash: null, invisibleMode: true, isVisible: false })
  await google().expect(403)
  await google({ email: RADAR_EVENT_OWNER_EMAIL.toUpperCase() }).expect(403)
  await connect(generateToken({ userId: institution.userId, email, firstName: institution.firstName })).expect(401)
  await expect(institution.update({ googleId: sub })).rejects.toThrow(/users_account_type_check/)
  await expect(sequelize.query("UPDATE users SET account_type='personal', username='test-1234'"))
    .rejects.toThrow(/users_account_type_check/)
})

it.each([{ exp: 1 }, { exp: Math.floor(Date.now() / 1000) - 1 }, { aud: "wrong" },
  { iss: "https://other.org" }, { sub: "" }, { email_verified: false }, { email: undefined }])(
  "rejects invalid signed claims %j", async fields => {
    const result = await google(fields).expect(401)
    expect(result.body).not.toHaveProperty("data")
    expect(await User.count()).toBe(0)
  },
)

it("rolls back user and profile if creating the subscription fails", async () => {
  const failure = jest.spyOn(Subscription, "create").mockRejectedValueOnce(new Error("simulated failure"))
  try {
    await google({ email: "other@example.org" }).expect(500)
    expect(await User.count()).toBe(0)
    expect(await Profile.count()).toBe(0)
    expect(sendVerificationEmail).not.toHaveBeenCalled()
  } finally {
    failure.mockRestore()
  }
})

it("allows only one verified owner of a Google subject across accounts", async () => {
  const other = "second@gmail.com"
  const first = await register().expect(201)
  const second = await register(other).expect(201)
  await User.update({ isVerified: true }, { where: { accountType: "personal" } })
  await connect(first.body.data.token).expect(200)
  await connect(second.body.data.token, { email: other }).expect(409)
  expect((await User.unscoped().findByPk(second.body.data.user.userId))?.googleId).toBeNull()
})

it("keeps password sign-in available if Google is disabled", async () => {
  config.googleClientId = ""
  try {
    await google().expect(503)
    await register().expect(201)
    await login().expect(200)
  } finally {
    config.googleClientId = clientId
  }
})

it("rejects a modified signature, invalid request bodies and excessive requests", async () => {
  const idToken = token().replace(/\.[^.]+$/, ".invalid")
  const invalid = await request(app).post(route).send({ idToken }).expect(401)
  expect(invalid.text).not.toContain(idToken)
  await google({}, { isVerified: true }).expect(422)
  for (let i = 2; i < 30; i++) await request(app).post(route).send({}).expect(422)
  await request(app).post(link).send({}).expect(429)
})

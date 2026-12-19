import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { Client } from "pg";
import type { Model, ModelStatic } from "sequelize";
import request from "supertest";
import app from "../app";
import { sendEmail } from "../config/email";
import { sequelize, Profile, Subscription, SubscriptionPlan, User } from "../models";
import { initializeSocket } from "../config/socket";
import { publicDistance } from "../services/radar-proximity";
import type { IRadarNearbyResponse } from "../interfaces/radar.interface";
import logger from "../utils/logger";
import { generateToken } from "../utils/jwt";

jest.mock("../config/email", () => ({
  sendEmail: jest.fn().mockResolvedValue(undefined),
}));

const schema = `radar_verification_${randomUUID().replace(/-/g, "")}`;
const flag = "RADAR_ALLOW_UNVERIFIED_USERS";
const origin = { latitude: -31.63, longitude: -60.70, radius: 1000 };
const radar = "/api/radar/nearby";
const privateLocation = /"(?:\w*(?:latitude|longitude|distance|meters|azimuth|bearing|coordinates)\w*|sector|lat|lng)"\s*:/i;
const password = "test-password";
let freePlan: SubscriptionPlan;

const auth = (user: User) => `Bearer ${generateToken({
  userId: user.userId, email: user.email, firstName: user.firstName,
})}`;

const nearby = (user: User) =>
  request(app).get(radar).query(origin).set("Authorization", auth(user)).expect(200);

function assertPublicProximity({ users, signals }: IRadarNearbyResponse) {
  for (const { lastLatitude, lastLongitude, distance, ...rest } of users) {
    expect([lastLatitude, lastLongitude]).toStrictEqual([null, null]);
    expect(Number.isFinite(distance)).toBe(true);
    expect(distance).toBeGreaterThanOrEqual(50);
    expect(JSON.stringify(rest)).not.toMatch(privateLocation);
  }
  for (const { distance, ...rest } of signals) {
    expect(Number.isFinite(distance)).toBe(true);
    expect(distance).toBeGreaterThanOrEqual(50);
    expect(JSON.stringify(rest)).not.toMatch(privateLocation);
  }
}

async function createUser(isVerified: boolean) {
  const user = await User.create({
    firstName: "Radar",
    lastName: "Test",
    email: `${randomUUID()}@example.org`,
    passwordHash: "unused",
    googleId: randomUUID(),
    isVerified,
  });
  await Profile.create({ userId: user.userId });
  await Subscription.create({
    userId: user.userId,
    planId: freePlan.subscriptionPlanId,
    status: "active",
    startDate: new Date(),
    endDate: new Date("9999-12-31"),
  });
  return user;
}

async function finishProfile(user: User) {
  await request(app).patch("/api/users").set("Authorization", auth(user))
    .send({ displayName: user.firstName }).expect(200);
  await request(app).patch("/api/users/location").set("Authorization", auth(user))
    .send({ latitude: origin.latitude, longitude: origin.longitude }).expect(200);
  await request(app).patch("/api/users/visibility").set("Authorization", auth(user))
    .send({ isVisible: true }).expect(200);
  await user.reload();
}

beforeAll(async () => {
  sequelize.addHook("afterConnect", async (client: Client) => {
    await client.query(`SET search_path TO "${schema}", public`);
  });
  await sequelize.query(`CREATE SCHEMA "${schema}"`);
  const models = sequelize.modelManager.getModelsTopoSortedByForeignKey();
  if (!models) throw new Error("Test models contain circular foreign keys");
  for (const model of models.reverse() as ModelStatic<Model>[]) {
    await model.schema(schema).sync();
  }
  await sequelize.query(`CREATE TABLE signal_openings (
    signal_id UUID REFERENCES signals(signal_id) ON DELETE CASCADE,
    viewer_id UUID REFERENCES users(user_id) ON DELETE CASCADE,
    opening_id UUID, PRIMARY KEY (signal_id, viewer_id, opening_id)
  )`);
  freePlan = await SubscriptionPlan.create({ name: "Free", price: 0, features: {}, isActive: true });
}, 30000);

afterAll(async () => {
  try {
    await sequelize.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  } finally {
    await sequelize.close();
  }
});

let previousFlag: string | undefined;

beforeEach(() => {
  previousFlag = process.env[flag];
  process.env[flag] = "true";
});

afterEach(async () => {
  if (previousFlag === undefined) delete process.env[flag];
  else process.env[flag] = previousFlag;
  await sequelize.query(`TRUNCATE "${schema}".users CASCADE`);
});

it.each([
  [false, false],
  [false, true],
  [true, false],
])("supports nearby interactions when sender verified=%s and receiver verified=%s", async (senderVerified, receiverVerified) => {
  const sender = await createUser(senderVerified);
  const receiver = await createUser(receiverVerified);
  await finishProfile(sender);
  await finishProfile(receiver);

  await request(app).get(radar).query(origin).expect(401);
  for (const [viewer, target] of [[sender, receiver], [receiver, sender]]) {
    const discovery = await nearby(viewer);
    expect(discovery.text).not.toMatch(/google_?id/i);
    assertPublicProximity(discovery.body.data);
    const context = await request(app).get(`/api/users/${target.userId}/context`).set("Authorization", auth(viewer)).expect(200);
    expect(context.text).not.toMatch(privateLocation);
    expect(discovery.body.data.users[0]).toMatchObject({ distance: 50 });
    expect(discovery.body.data.users.map((user: User) => user.userId)).toEqual([target.userId]);
    expect(discovery.body.data.users[0]).not.toHaveProperty("isVerified");
    expect(discovery.body.data.users[0]).not.toHaveProperty("emailVerificationRequired");

    await request(app).post("/api/profile/views").set("Authorization", auth(viewer))
      .send({ viewedId: target.userId }).expect(201);
    const views = await request(app).get("/api/profile/views").set("Authorization", auth(target)).expect(201);
    expect(views.body.data).toEqual([expect.objectContaining({ viewerId: viewer.userId })]);

    const signal = await request(app).post("/api/signals/send").set("Authorization", auth(target))
      .send({ note: "Hola desde Radar" }).expect(201);
    const updatedDiscovery = await nearby(viewer);
    expect(updatedDiscovery.body.data.signals).toEqual(expect.arrayContaining([
      expect.objectContaining({ signalId: signal.body.signalId, senderId: target.userId, distance: 50 }),
    ]));
    assertPublicProximity(updatedDiscovery.body.data);
    const detail = await request(app).get(`/api/signals/${signal.body.signalId}`).set("Authorization", auth(viewer)).expect(200);
    expect(detail.text).not.toMatch(privateLocation);
    const sent = await request(app).post("/api/messages").set("Authorization", auth(viewer))
      .send({ receiverId: target.userId, content: "Respuesta", signalId: signal.body.signalId }).expect(201);
    const history = await request(app).get(`/api/messages/${viewer.userId}`).set("Authorization", auth(target)).expect(200);
    expect(history.text).not.toMatch(/google_?id/i);
    const recent = await request(app).get("/api/messages").set("Authorization", auth(target)).expect(200);
    const notifications = await request(app).get("/api/notifications").set("Authorization", auth(target)).expect(200);
    expect(recent.body.data.conversations).toHaveLength(1);
    for (const result of [sent, history, recent, notifications, views]) expect(result.text).not.toMatch(privateLocation);
    expect(history.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ senderId: viewer.userId, receiverId: target.userId, signalId: signal.body.signalId }),
    ]));
  }

  const connection = await request(app).post("/api/connections").set("Authorization", auth(sender))
    .send({ receiverId: receiver.userId }).expect(201);
  const { connectionId } = connection.body.data;
  const pending = await request(app).get("/api/connections/pendings").set("Authorization", auth(receiver)).expect(200);
  const outgoing = await request(app).get("/api/connections/pendings/me").set("Authorization", auth(sender)).expect(200);
  expect(outgoing.text).not.toMatch(privateLocation);
  expect(pending.text).not.toMatch(privateLocation);
  expect(pending.text).not.toMatch(/google_?id/i);
  expect(pending.body.data).toEqual([expect.objectContaining({ connectionId })]);
  await request(app).patch(`/api/connections/${connectionId}`).set("Authorization", auth(receiver))
    .send({ status: "accepted" }).expect(200);
  const accepted = await request(app).get("/api/connections/accepted").set("Authorization", auth(sender)).expect(200);
  expect(accepted.text).not.toMatch(privateLocation);
  expect(accepted.text).not.toMatch(/google_?id/i);
  expect(accepted.body.data).toEqual([expect.objectContaining({ connectionId, status: "accepted" })]);

  expect((await sender.reload()).isVerified).toBe(senderVerified);
  expect((await receiver.reload()).isVerified).toBe(receiverVerified);
});

it("preserves visibility and distance filters and restores the previous policy when disabled or unset", async () => {
  const verified = await createUser(true);
  const pending = await createUser(false);
  const hidden = await createUser(false);
  const distant = await createUser(false);
  for (const user of [verified, pending, hidden, distant]) await finishProfile(user);
  await hidden.update({ invisibleMode: true });
  await distant.update({ lastLatitude: 0 });

  const enabled = await nearby(verified);
  expect(enabled.body.data.users.map((user: User) => user.userId)).toEqual([pending.userId]);

  process.env[flag] = "false";
  expect((await nearby(verified)).body.data.users).toEqual([]);
  expect((await nearby(pending)).body.data.users.map((user: User) => user.userId)).toEqual([verified.userId]);
  const newPending = await createUser(false);
  await finishProfile(newPending);
  expect(newPending.isVisible).toBe(false);

  delete process.env[flag];
  const account = await request(app).get("/api/users").set("Authorization", auth(pending)).expect(200);
  expect(account.body.data).toMatchObject({ isVerified: false, emailVerificationRequired: true, isVisible: false });
  expect((await nearby(verified)).body.data.users).toEqual([]);
  expect((await pending.reload()).isVisible).toBe(true);
  expect(pending.isVerified).toBe(false);
});

it("allows a pending user to register, resend and confirm their email while Radar is enabled", async () => {
  const email = "verify@example.org";
  const registration = await request(app).post("/api/auth/register")
    .send({ firstName: "Radar", lastName: "Test", email, password, language: "es" }).expect(201);
  const { token, user } = registration.body.data;
  expect(user.isVerified).toBe(false);
  expect(sendEmail).toHaveBeenCalledTimes(1);
  const account = await User.findByPk(user.userId, { rejectOnEmpty: true });
  await finishProfile(account);
  expect((await nearby(account)).body.data.users).toEqual([]);

  await request(app).post("/api/auth/resend-verification").send({ email }).expect(200);
  expect(sendEmail).toHaveBeenCalledTimes(2);
  const mail = jest.mocked(sendEmail).mock.calls[1][0];
  const verificationPath = mail.html.match(/\/api\/auth\/verify-email\/[a-f0-9]{64}/)?.[0];
  expect(verificationPath).toBeDefined();
  const before = await request(app).get("/api/users").set("Authorization", `Bearer ${token}`).expect(200);
  expect(before.body.data.isVerified).toBe(false);

  await request(app).get(verificationPath!).expect(302);
  const after = await request(app).get("/api/users").set("Authorization", `Bearer ${token}`).expect(200);
  expect(after.body.data.isVerified).toBe(true);
  expect((await account.reload()).emailVerificationToken).toBeNull();
});

it.each(["true", "false"])("keeps old positions private after saving, verifying and logging in (allow=%s)", async allow => {
  process.env[flag] = allow;
  const viewer = await createUser(true);
  const email = "pending@example.org";
  const registration = await request(app).post("/api/auth/register")
    .send({ firstName: "Radar", lastName: "Test", email, password, language: "es" }).expect(201);
  const { user, token } = registration.body.data;
  const emailVerificationRequired = allow !== "true";
  expect(user).toMatchObject({ emailVerificationRequired, isVisible: false, invisibleMode: false, displayName: null });
  const authorization = `Bearer ${token}`;
  await request(app).patch("/api/users/location").set("Authorization", authorization).send(origin).expect(200);
  const save = (displayName: string) => request(app).patch("/api/profile").set("Authorization", authorization)
    .send({ User: { displayName, invisibleMode: false } });
  await save("   ").expect(422);
  await save("🌎".repeat(51)).expect(422);
  const nickname = "🌎".repeat(50);
  const saved = await save(`  ${nickname}  `).expect(200);
  expect(saved.body.data.User).toMatchObject({ displayName: nickname, isVisible: false, emailVerificationRequired });
  const profile = await request(app).get("/api/profile").set("Authorization", authorization).expect(200);
  expect(profile.body.data.User).toMatchObject({ isVerified: false, emailVerificationRequired });
  expect((await nearby(viewer)).body.data.users).toEqual([]);
  if (allow === "false") {
    // Simulate a legacy activation that is currently hidden by policy.
    await User.update({ isVisible: true }, { where: { userId: user.userId } });
    expect((await nearby(viewer)).body.data.users).toEqual([]);
  }
  const calls = jest.mocked(sendEmail).mock.calls;
  const path = calls[calls.length - 1][0].html.match(/\/api\/auth\/verify-email\/[a-f0-9]{64}/)![0];
  await request(app).get(path).expect(302);
  const login = await request(app).post("/api/auth/login").send({ email, password }).expect(200);
  expect(login.body.data.user).toMatchObject({ emailVerificationRequired, isVerified: true, isVisible: false, invisibleMode: false });
  expect((await nearby(viewer)).body.data.users).toEqual([]);
});

it("only publishes with explicit consent and never overrides an invisible account", async () => {
  const viewer = await createUser(true);
  const target = await createUser(false);
  const patch = (path: string, body: object) => request(app).patch(`/api/${path}`).set("Authorization", auth(target)).send(body);
  const location = (body: object) => patch("users/location", body);
  const activation = { ...origin, activateRadar: true, noticeVersion: "radar-visibility-v1" };
  await location({ latitude: 0, longitude: 0, activateRadar: false }).expect(200);
  await location(activation).expect(403);
  await patch("users", { displayName: "Ana", isVisible: true }).expect(200);
  await location({ ...origin, activateRadar: true }).expect(422);
  await location({ ...activation, noticeVersion: "invalid" }).expect(422);
  await location({ ...activation, latitude: 91 }).expect(422);
  process.env[flag] = "false";
  await location(activation).expect(403);
  expect(Number((await target.reload()).lastLatitude)).toBe(0);
  expect(target.isVisible).toBe(false);
  process.env[flag] = "true";
  const log = jest.spyOn(logger, "info");
  try {
    const result = await location(activation).expect(200);
    expect(result.body.data).toMatchObject({ isVisible: true, invisibleMode: false });
    await location(activation).expect(200);
    expect(log.mock.calls.filter(([message]) => message === "Radar activated")).toEqual([
      ["Radar activated", { userId: target.userId, noticeVersion: activation.noticeVersion }],
    ]);
  } finally {
    log.mockRestore();
  }
  await patch("profile", { User: { displayName: "Ana 🌞" } }).expect(200);
  expect((await nearby(viewer)).body.data.users).toMatchObject([{ userId: target.userId, displayName: "Ana 🌞" }]);
  const me = await request(app).get("/api/profile").set("Authorization", auth(target)).expect(200);
  expect(Number(me.body.data.User.lastLatitude)).toBe(origin.latitude);
  expect(Number(me.body.data.User.lastLongitude)).toBe(origin.longitude);
  await Promise.all([patch("users/visibility", { isVisible: false }).expect(200), location(activation).expect([200, 403])]);
  await patch("profile", { User: { displayName: "Nuevo", invisibleMode: false } }).expect(200);
  await location({ ...activation, latitude: 5 }).expect(403);
  expect((await target.reload()).invisibleMode).toBe(true);
  expect(Number(target.lastLatitude)).toBe(origin.latitude);
  expect((await nearby(viewer)).body.data.users).toEqual([]);
});

it.each([null, undefined, "10", -1, NaN, Infinity, -Infinity])("rejects invalid distances (%s)", value => {
  expect(() => publicDistance(value)).toThrow("Invalid radar distance");
});

// WGS84 equatorial arc. Vary the query origin to avoid rounding stored DECIMAL coordinates.
const longitudeAt = (meters: number) => meters * 180 / (Math.PI * 6378137);

it("filters people, signals and openings by real distance before applying the public minimum", async () => {
  const viewer = await createUser(true);
  const target = await createUser(true);
  await finishProfile(viewer);
  await finishProfile(target);
  await target.update({ lastLatitude: 0, lastLongitude: 0 });
  await Profile.update({ showLocation: false, province: "Santa Fe" }, { where: { userId: target.userId } });
  const signal = await request(app).post("/api/signals/send").set("Authorization", auth(target))
    .send({ note: "Hola" }).expect(201);
  const position = { latitude: 0, longitude: 0, radius: 2000 };
  const search = () => request(app).get(radar).set("Authorization", auth(viewer)).query(position).expect(200);
  const open = () => request(app).post(`/api/signals/${signal.body.signalId}/views`).set("Authorization", auth(viewer))
    .send({ openingId: randomUUID(), position });

  for (const [meters, distance] of [[0, 50], [10, 50], [49, 50], [50, 50], [120, 120], [1500, 1500]]) {
    position.longitude = longitudeAt(meters);
    const { data } = (await search()).body;
    assertPublicProximity(data);
    expect(data.users).toMatchObject([{ userId: target.userId, distance, Profile: { showLocation: false, province: null } }]);
    expect(data.signals).toMatchObject([{ senderId: target.userId, distance }]);
  }
  await Profile.update({ showLocation: true }, { where: { userId: target.userId } });
  expect((await search()).body.data.users).toMatchObject([{ distance: 1500, Profile: { province: "Santa Fe" } }]);
  position.radius = 20;
  position.longitude = longitudeAt(19);
  expect((await search()).body.data).toMatchObject({ users: [{ distance: 50 }], signals: [{ distance: 50 }] });
  await open().expect(200);
  position.longitude = longitudeAt(21);
  expect((await search()).body.data).toMatchObject({ users: [], signals: [] });
  await open().expect(404);
});

it("preserves the real order when public distances tie", async () => {
  const viewer = await createUser(true);
  const [far, near] = [await createUser(true), await createUser(true)].sort((a, b) => a.userId.localeCompare(b.userId));
  await far.update({ isVisible: true, lastLatitude: 0, lastLongitude: longitudeAt(40) });
  await near.update({ isVisible: true, lastLatitude: 0, lastLongitude: longitudeAt(5) });
  const result = await request(app).get(radar).set("Authorization", auth(viewer))
    .query({ latitude: 0, longitude: 0, radius: 50 }).expect(200);
  expect(result.body.data.users).toMatchObject([
    { userId: near.userId, distance: 50 }, { userId: far.userId, distance: 50 },
  ]);
});

it("matches REST over Socket.IO and invalidates small movements without coordinates", async () => {
  const viewer = await createUser(true);
  const target = await createUser(true);
  await finishProfile(target);
  await target.update({ lastLatitude: 0, lastLongitude: 0 });
  await request(app).post("/api/signals/send").set("Authorization", auth(target)).send({ note: "Hola" }).expect(201);
  const position = { latitude: 0, longitude: 0, radius: 20 };
  const rest = await request(app).get(radar).query(position).set("Authorization", auth(viewer)).expect(200);
  expect(rest.body.data).toMatchObject({ users: [{ distance: 50 }], signals: [{ distance: 50 }] });
  assertPublicProximity(rest.body.data);
  const server = createServer();
  const io = initializeSocket(server);
  server.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    // Engine.IO polling: 40 connects, 42 sends events and 43 acknowledges the watch.
    const path = "/socket.io/?EIO=4&transport=polling";
    const handshake = await request(server).get(path).expect(200);
    const endpoint = path + "&sid=" + JSON.parse(handshake.text.slice(1)).sid;
    const send = (packet: string) => request(server).post(endpoint).type("text/plain").send(packet).expect(200);
    const read = async () => (await request(server).get(endpoint).timeout(3000).expect(200)).text;
    const readEvent = async () => JSON.parse((await read()).slice(2));
    await send("40" + JSON.stringify({ token: auth(viewer).slice(7) }));
    expect(await read()).toMatch(/^40/);
    await send("421" + JSON.stringify(["radar:watch", position]));
    expect(await read()).toBe("431[true]");
    await send("42" + JSON.stringify(["nearby:fetch", { lat: 0, lng: 0, radius: 20 }]));
    expect(await readEvent()).toEqual(["nearby:update", rest.body.data]);

    const move = (meters: number) => request(app).patch("/api/users/location").set("Authorization", auth(target))
      .send({ latitude: 0, longitude: longitudeAt(meters) }).expect(200);
    await move(10);
    expect(await readEvent()).toEqual(["location-updated", { userId: target.userId, timestamp: expect.any(String) }]);
    await move(30);
    expect(await readEvent()).toEqual(["radar:visibility-changed", { userId: target.userId, isVisible: false }]);
    await move(10);
    expect(await readEvent()).toEqual(["location-updated", { userId: target.userId, timestamp: expect.any(String) }]);
    await request(app).patch("/api/users/visibility").set("Authorization", auth(target)).send({ isVisible: false }).expect(200);
    expect(await readEvent()).toEqual(["radar:visibility-changed", { userId: target.userId, isVisible: false }]);
    await send("42" + JSON.stringify(["nearby:fetch", { lat: 0, lng: 0, radius: 20 }]));
    expect(await readEvent()).toEqual(["nearby:update", { users: [], events: [], signals: [] }]);
  } finally {
    await io.close();
  }
});

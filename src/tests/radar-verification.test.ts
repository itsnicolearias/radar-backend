import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import type { Model, ModelStatic } from "sequelize";
import request from "supertest";
import app from "../app";
import { sendEmail } from "../config/email";
import { sequelize, Profile, Subscription, SubscriptionPlan, User } from "../models";
import { generateToken } from "../utils/jwt";

jest.mock("../config/email", () => ({
  sendEmail: jest.fn().mockResolvedValue(undefined),
}));

const schema = `radar_verification_${randomUUID().replace(/-/g, "")}`;
const flag = "RADAR_ALLOW_UNVERIFIED_USERS";
const origin = { latitude: -31.63, longitude: -60.70, radius: 1000 };
const radar = "/api/radar/nearby";
const password = "test-password";
let freePlan: SubscriptionPlan;

const auth = (user: User) => `Bearer ${generateToken({
  userId: user.userId, email: user.email, firstName: user.firstName,
})}`;

const nearby = (user: User) =>
  request(app).get(radar).query(origin).set("Authorization", auth(user)).expect(200);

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
    expect(discovery.body.data.users.map((user: User) => user.userId)).toEqual([target.userId]);
    expect(discovery.body.data.users[0]).not.toHaveProperty("isVerified");

    await request(app).post("/api/profile/views").set("Authorization", auth(viewer))
      .send({ viewedId: target.userId }).expect(201);
    const views = await request(app).get("/api/profile/views").set("Authorization", auth(target)).expect(201);
    expect(views.body.data).toEqual([expect.objectContaining({ viewerId: viewer.userId })]);

    const signal = await request(app).post("/api/signals/send").set("Authorization", auth(target))
      .send({ note: "Hola desde Radar" }).expect(201);
    const updatedDiscovery = await nearby(viewer);
    expect(updatedDiscovery.body.data.signals).toEqual(expect.arrayContaining([
      expect.objectContaining({ signalId: signal.body.signalId, senderId: target.userId }),
    ]));
    await request(app).get(`/api/signals/${signal.body.signalId}`).set("Authorization", auth(viewer)).expect(200);
    await request(app).post("/api/messages").set("Authorization", auth(viewer))
      .send({ receiverId: target.userId, content: "Respuesta", signalId: signal.body.signalId }).expect(201);
    const history = await request(app).get(`/api/messages/${viewer.userId}`).set("Authorization", auth(target)).expect(200);
    expect(history.text).not.toMatch(/google_?id/i);
    expect(history.body.data).toEqual(expect.arrayContaining([
      expect.objectContaining({ senderId: viewer.userId, receiverId: target.userId, signalId: signal.body.signalId }),
    ]));
  }

  const connection = await request(app).post("/api/connections").set("Authorization", auth(sender))
    .send({ receiverId: receiver.userId }).expect(201);
  const { connectionId } = connection.body.data;
  const pending = await request(app).get("/api/connections/pendings").set("Authorization", auth(receiver)).expect(200);
  expect(pending.text).not.toMatch(/google_?id/i);
  expect(pending.body.data).toEqual([expect.objectContaining({ connectionId })]);
  await request(app).patch(`/api/connections/${connectionId}`).set("Authorization", auth(receiver))
    .send({ status: "accepted" }).expect(200);
  const accepted = await request(app).get("/api/connections/accepted").set("Authorization", auth(sender)).expect(200);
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

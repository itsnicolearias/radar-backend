import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { DataTypes, type QueryInterface } from "sequelize";
import request from "supertest";
import app from "../app";
import { sequelize } from "../models";
import eventService from "../services/event.service";
import { generateToken } from "../utils/jwt";

const schema = `be01_${randomUUID().replace(/-/g, "")}`;
const owner = randomUUID();
const visitor = randomUUID();
const thirdUser = randomUUID();
const events = "/api/events";

const auth = (userId: string) => `Bearer ${generateToken({
  userId, email: `${userId}@example.com`, firstName: "Test",
})}`;

const daysFromNow = (days: number) => new Date(Date.now() + days * 86400000).toISOString();
const validEvent = () => ({
  title: "Festival",
  location: "  Buenos Aires  ",
  latitude: -34.6037,
  longitude: -58.3816,
  startDate: daysFromNow(1),
  endDate: daysFromNow(4),
  category: "music",
});

const createEvent = (fields: Record<string, unknown> = {}, userId = owner) =>
  request(app).post(events).set("Authorization", auth(userId)).send({ ...validEvent(), ...fields });

type Migration = { up: (_queryInterface: QueryInterface) => Promise<void> };

describe("Event API", () => {
  beforeAll(async () => {
    sequelize.addHook("afterConnect", async (client: Client) => {
      await client.query(`SET search_path TO "${schema}", public`);
    });
    await sequelize.query(`CREATE SCHEMA "${schema}"`);
    await sequelize.query(`
      CREATE TABLE users (
        user_id uuid PRIMARY KEY,
        display_name text,
        email text,
        password_hash text
      )
    `);
    await sequelize.query(`
      INSERT INTO users VALUES
        ($1, 'Organizer', 'owner@example.com', 'private-hash'),
        ($2, 'Visitor', 'visitor@example.com', 'another-hash'),
        ($3, 'Third', 'third@example.com', 'third-hash')
    `, { bind: [owner, visitor, thirdUser] });

    const migrations = [
      await import("../migrations/20251031033621-create-events-table"),
      await import("../migrations/20251031033632-create-event-interests-table"),
      await import("../migrations/20251105074503-create-subscription-plans-table"),
      await import("../seeders/20251105074535-add-subscription-plans"),
      await import("../migrations/20261207121000-guard-event-writes"),
    ] as unknown as Migration[];

    for (const migration of migrations) {
      await migration.up(sequelize.getQueryInterface());
    }
    await sequelize.getQueryInterface().addColumn({ tableName: "events", schema }, "category", {
      type: DataTypes.STRING,
    });
  }, 30000);

  beforeEach(async () => {
    await sequelize.query("TRUNCATE events, event_interests");
  });

  afterAll(async () => {
    try {
      await sequelize.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await sequelize.close();
    }
  });

  it("aligns Free and Radar Plus permissions and creates multi-day events preserving false and category", async () => {
    const [free, premium] = await createPlans();
    expect(free).toMatchObject({ name: "Free", features: { canCreateEvents: true, signalLimit: 1 } });
    expect(premium).toMatchObject({ name: "Radar Plus", features: { canCreateEvents: true, filterRangeKm: 30 } });
    const privateEvent = await createEvent({ isPublic: false, latitude: 0, longitude: 0, userId: visitor });
    expect(privateEvent.status).toBe(201);
    expect(privateEvent.body).toMatchObject({
      isPublic: false, category: "music", location: "Buenos Aires", userId: owner,
      latitude: "0.0000000", longitude: "0.0000000",
    });
    const publicEvent = await createEvent({ latitude: -90, longitude: 180 }, visitor);
    expect(publicEvent.status).toBe(201);
    expect(publicEvent.body.isPublic).toBe(true);
  });

  const equalDate = daysFromNow(2);
  it.each([
    ["missing location", { location: undefined }],
    ["blank location", { location: "  " }],
    ["missing latitude", { latitude: undefined }],
    ["missing longitude", { longitude: undefined }],
    ["latitude outside range", { latitude: 90.1 }],
    ["longitude outside range", { longitude: -180.1 }],
    ["string coordinate", { longitude: "-58" }],
    ["missing end date", { endDate: undefined }],
    ["invalid end date", { endDate: "tomorrow" }],
    ["end before start", { endDate: daysFromNow(0) }],
    ["equal dates", { startDate: equalDate, endDate: equalDate }],
    ["completed event", { startDate: daysFromNow(-2), endDate: daysFromNow(-1) }],
  ])("rejects %s", async (_case, fields) => {
    expect((await createEvent(fields)).status).toBe(422);
  });

  it("enforces visibility and projects safe associations in lists and details", async () => {
    const visible = await createEvent();
    const hidden = await createEvent({ isPublic: false });
    const visibleId = visible.body.eventId;
    const hiddenId = hidden.body.eventId;

    for (const userId of [visitor, thirdUser]) {
      expect((await request(app).post(`${events}/${visibleId}/interest`).set("Authorization", auth(userId))).status).toBe(204);
    }

    const anonymous = await request(app).get(`${events}?all=false`);
    expect(anonymous.body.count).toBe(1);
    expect(anonymous.body.rows[0]).toMatchObject({ eventId: visibleId });
    const all = await request(app).get(`${events}?all=true`).set("Authorization", auth(owner));
    expect(all.body.map(({ eventId }: { eventId: string }) => eventId)).toEqual(expect.arrayContaining([visibleId, hiddenId]));
    const outsider = await request(app).get(`${events}?all=true`).set("Authorization", auth(visitor));
    expect(outsider.body.map(({ eventId }: { eventId: string }) => eventId)).toEqual([visibleId]);

    const detail = await request(app).get(`${events}/${visibleId}`).set("Authorization", auth(visitor));
    expect(detail.body.Organizer).toEqual({ userId: owner, displayName: "Organizer" });
    expect(detail.body.InterestedUsers).toEqual(expect.arrayContaining([
      { userId: visitor, displayName: "Visitor" },
      { userId: thirdUser, displayName: "Third" },
    ]));
    expect((await request(app).get(`${events}/${hiddenId}`).set("Authorization", auth(visitor))).status).toBe(404);
    expect((await request(app).get(`${events}/${hiddenId}`).set("Authorization", auth(owner))).status).toBe(200);
    expect((await request(app).get(`${events}?page=0`)).status).toBe(400);
    expect((await request(app).get(`${events}/invalid`).set("Authorization", auth(owner))).status).toBe(400);
    expect((await request(app).get(`${events}/${visibleId}`)).status).toBe(401);
  });

  it("validates resulting dates and serializes concurrent partial PUTs", async () => {
    const created = await createEvent();
    const eventPath = `${events}/${created.body.eventId}`;
    const put = (body: Record<string, unknown>) =>
      request(app).put(eventPath).set("Authorization", auth(owner)).send(body);

    expect((await put({ startDate: daysFromNow(5) })).status).toBe(422);
    expect((await put({ endDate: daysFromNow(0) })).status).toBe(422);
    const concurrent = await Promise.all([put({ startDate: daysFromNow(3) }), put({ endDate: daysFromNow(2) })]);
    expect(concurrent.map(({ status }) => status).sort()).toEqual([200, 422]);
    const updated = await put({ isPublic: false, category: "arts" });
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ isPublic: false, category: "arts" });
  });

  it("checks interest visibility after a public event becomes private", async () => {
    const created = await createEvent();
    const path = `${events}/${created.body.eventId}`;
    const interest = `${path}/interest`;
    const outsider = auth(visitor);
    expect((await request(app).put(path).set("Authorization", outsider).send({ title: "Other" })).status).toBe(403);
    expect((await request(app).delete(path).set("Authorization", outsider)).status).toBe(403);
    expect((await request(app).post(interest).set("Authorization", outsider)).status).toBe(204);
    expect((await request(app).post(interest).set("Authorization", outsider)).status).toBe(409);
    const interested = await request(app).get(interest).set("Authorization", outsider);
    expect(interested.body).toMatchObject({ InterestedUsers: [{ userId: visitor, displayName: "Visitor" }] });

    expect((await request(app).put(path).set("Authorization", auth(owner)).send({ isPublic: false })).status).toBe(200);
    for (const method of ["get", "post", "delete"] as const) {
      expect((await request(app)[method](interest).set("Authorization", outsider)).status).toBe(404);
    }
    expect((await request(app).post(interest).set("Authorization", auth(owner))).status).toBe(204);
    expect((await request(app).delete(interest).set("Authorization", auth(owner))).status).toBe(204);
    expect((await request(app).delete(interest).set("Authorization", auth(owner))).status).toBe(404);
    expect((await request(app).delete(path).set("Authorization", auth(owner))).status).toBe(204);
    expect((await request(app).get(path).set("Authorization", auth(owner))).status).toBe(404);
  });

  it("preserves legacy fields until they can be repaired using real data", async () => {
    const id = randomUUID();
    await sequelize.transaction(async (transaction) => {
      await sequelize.query("ALTER TABLE events DISABLE TRIGGER radar_validate_event_write", { transaction });
      await sequelize.query(`
        INSERT INTO events (event_id, user_id, title, start_date, created_at, updated_at)
        VALUES ($1, $2, 'Historic', $3, now(), now())
      `, { bind: [id, owner, daysFromNow(-8)], transaction });
      await sequelize.query("ALTER TABLE events ENABLE TRIGGER radar_validate_event_write", { transaction });
    });
    const path = `${events}/${id}`;
    const put = (body: Record<string, unknown>) =>
      request(app).put(path).set("Authorization", auth(owner)).send(body);

    const renamed = await put({ title: "Historic title corrected" });
    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({ location: null, latitude: null, longitude: null, endDate: null });
    expect((await put({ startDate: daysFromNow(-10) })).status).toBe(422);
    expect((await put({ endDate: daysFromNow(-6) })).status).toBe(200);

    await expect(sequelize.query(`
      INSERT INTO events (event_id, user_id, title, start_date, created_at, updated_at)
      VALUES ($1, $2, 'Invalid insert', now(), now(), now())
    `, { bind: [randomUUID(), owner] })).rejects.toMatchObject({
      parent: { code: "23514" },
    });
  });

  it("filters visible nearby events in the existing PostGIS query", async () => {
    const visible = await createEvent();
    const hidden = await createEvent({ isPublic: false });
    const origin = { latitude: -34.6037, longitude: -58.3816, radius: 1000 };
    const results = await eventService.getNearbyEvents(origin, visitor);
    expect(results.map(({ eventId }) => eventId)).toEqual([visible.body.eventId]);
    const ownerResults = await eventService.getNearbyEvents(origin, owner);
    expect(ownerResults.map(({ eventId }) => eventId)).toEqual(expect.arrayContaining([visible.body.eventId, hidden.body.eventId]));
  });
});

async function createPlans() {
  await sequelize.query(`
    UPDATE subscription_plans SET features = jsonb_set(features, '{canCreateEvents}', 'false')
    WHERE name IN ('Free', 'Radar Plus')
  `);
  const migration = await import("../migrations/20261207120000-enable-event-creation-for-plans") as unknown as Migration;
  const queryInterface = sequelize.getQueryInterface();
  await migration.up(queryInterface);
  await migration.up(queryInterface);
  const [rows] = await sequelize.query("SELECT name, features FROM subscription_plans ORDER BY name");
  return rows;
}

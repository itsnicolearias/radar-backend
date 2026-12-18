import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import { DataTypes, type QueryInterface } from "sequelize";
import request from "supertest";
import app from "../app";
import { config } from "../config/config";
import { georefAddress } from "./fixtures/georef";
import { GeoapifyProvider } from "../services/geocoding/geoapify.provider";
import * as cloudinary from "../services/image-storage/cloudinary.provider";
import { reserveGeoapifyCredit } from "../services/geocoding/geocoding-budget";
import { Event, Subscription, sequelize } from "../models";
import accountTypeMigration from "../migrations/20261208121000-add-user-account-type";
import moderationMigration from "../migrations/20261208120000-add-official-event-metadata";
import coversMigration from "../migrations/20261215120000-add-event-cover-cloudinary-id";
import schedulesMigration from "../migrations/20261209120000-add-event-schedules";
import observationsMigration from "../migrations/20261208122000-add-municipal-event-observations";
import radarDiscoveryMigration from "../migrations/20261210120000-add-radar-discovery-preferences";
import signalViewsMigration from "../migrations/20261210121000-count-signal-views";
import type { EventCreationAttributes } from "../interfaces/event.interface";
import eventService from "../services/event.service";
import { generateToken } from "../utils/jwt";

const schema = `events_${randomUUID().replace(/-/g, "")}`;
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

type Migration = { up: (_queryInterface: QueryInterface, _types: typeof DataTypes) => Promise<void> };
const hour = 60 * 60 * 1000;
const origin = { latitude: 0, longitude: 0, radius: 5000 };
const radar = "/api/radar/nearby";

const insertEvent = (fields: Partial<EventCreationAttributes> = {}) => Event.create({
  userId: owner,
  title: "Fixture",
  location: "Venue",
  latitude: 0,
  longitude: 0,
  startDate: new Date(Date.now() - hour),
  endDate: new Date(Date.now() + hour),
  category: "music",
  ...fields,
});

describe("Event API", () => {
  beforeAll(async () => {
    sequelize.addHook("afterConnect", async (client: Client) => {
      await client.query(`SET search_path TO "${schema}", public`);
      await client.query("SET TIME ZONE 'Pacific/Auckland'");
    });
    await sequelize.query(`CREATE SCHEMA "${schema}"`);
    const { default: users } = await import("../migrations/20250124000001-create-users-table");
    const { default: profiles } = await import("../migrations/20250124000002-create-profiles-table");
    const migrations = [
      users,
      profiles,
      (await import("../migrations/20250124000003-create-connections-table")).default,
      await import("../migrations/20251031033621-create-events-table"),
      await import("../migrations/20251031033632-create-event-interests-table"),
      await import("../migrations/20251105074503-create-subscription-plans-table"),
      await import("../seeders/20251105074535-add-subscription-plans"),
      await import("../migrations/20251105181858-create-signals-table"),
      await import("../migrations/20261207121000-guard-event-writes"),
      (await import("../migrations/20261207122000-add-event-geocoding")).default,
      (await import("../migrations/20261207123000-validate-event-geocoding")).default,
      (await import("../migrations/20261207124000-create-geocoding-usage")).default,
    ] as unknown as Migration[];

    for (const migration of migrations) {
      await migration.up(sequelize.getQueryInterface(), DataTypes);
    }
    await sequelize.query("ALTER TABLE users ADD COLUMN display_name text, ADD COLUMN birth_date timestamptz, ADD COLUMN is_visible boolean NOT NULL DEFAULT false");
    await sequelize.getQueryInterface().addColumn({ tableName: "events", schema }, "category", {
      type: DataTypes.STRING,
    });
    await sequelize.query("ALTER TABLE users ADD COLUMN email_verification_token text");
    await moderationMigration.up(sequelize.getQueryInterface());
    await accountTypeMigration.up(sequelize.getQueryInterface());
    await observationsMigration.up(sequelize.getQueryInterface());
    await schedulesMigration.up(sequelize.getQueryInterface());
    await coversMigration.up(sequelize.getQueryInterface());
    const { default: optionalCountryMigration } = await import("../migrations/20261209130000-allow-manual-event-without-country");
    await optionalCountryMigration.up(sequelize.getQueryInterface());
    await radarDiscoveryMigration.up(sequelize.getQueryInterface());
    await signalViewsMigration.up(sequelize.getQueryInterface());
    await (await import("../migrations/20261214110000-agenda")).default.up(sequelize.getQueryInterface());
    await (await import("../migrations/20261214111000-account-presence")).default.up(sequelize.getQueryInterface());
    await Subscription.schema(schema).sync();

    await sequelize.query(`
      INSERT INTO users (user_id, first_name, last_name, display_name, email, password_hash)
      VALUES
        ($1, 'Event', 'Owner', 'Organizer', 'owner@example.com', 'private-hash'),
        ($2, 'Event', 'Visitor', 'Visitor', 'visitor@example.com', 'another-hash'),
        ($3, 'Third', 'User', 'Third', 'third@example.com', 'third-hash')
    `, { bind: [owner, visitor, thirdUser] });
  }, 30000);

  beforeEach(async () => {
    await sequelize.query("TRUNCATE events, event_interests CASCADE");
  });

  afterEach(() => jest.restoreAllMocks());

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
    const privateEvent = await createEvent({ isPublic: false, latitude: 0, longitude: -58, userId: visitor });
    expect(privateEvent.status).toBe(201);
    expect(privateEvent.body).toMatchObject({
      isPublic: false, category: "music", location: "Buenos Aires", userId: owner,
      latitude: 0, longitude: -58,
    });
    const publicEvent = await createEvent({ latitude: -90, longitude: 180 }, visitor);
    expect(publicEvent.status).toBe(201);
    expect(publicEvent.body.isPublic).toBe(true);
  });

  it("uploads a cover with the event, exposes it in Events and Radar, and cleans up when replaced or deleted", async () => {
    const first = { secureUrl: "https://res.cloudinary.com/radar/image/upload/first.png", publicId: "first" };
    const second = { secureUrl: "https://res.cloudinary.com/radar/image/upload/second.png", publicId: "second" };
    const upload = jest.spyOn(cloudinary, "uploadEventCover").mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    const remove = jest.spyOn(cloudinary, "deleteEventCover").mockResolvedValue(undefined);
    const png = Buffer.from("89504e470d0a1a0a", "hex");
    const data = { ...validEvent(), startDate: new Date(Date.now() + hour).toISOString() };
    const create = () => request(app).post(events).set("Authorization", auth(owner)).field("event", JSON.stringify(data));
    await create().attach("image", Buffer.from("text"), { filename: "cover.png", contentType: "image/png" }).expect(400);
    expect(upload).not.toHaveBeenCalled();

    const created = await create().attach("image", png, "cover.png").expect(201);
    const id = created.body.eventId;
    expect(created.body).toMatchObject({ imageUrl: first.secureUrl, imageAuthorized: true });
    expect(created.body).not.toHaveProperty("coverCloudinaryPublicId");
    expect((await Event.unscoped().findByPk(id))?.coverCloudinaryPublicId).toBe(first.publicId);
    const cover = { eventId: id, imageUrl: first.secureUrl, imageAuthorized: true };
    await request(app).get(`${events}/${id}`).set("Authorization", auth(visitor)).expect(200)
      .expect(({ body }) => expect(body).toMatchObject(cover));
    await request(app).get(`${events}?all=true`).expect(200)
      .expect(({ body }) => expect(body).toEqual(expect.arrayContaining([expect.objectContaining(cover)])));
    await request(app).get(radar).query({ latitude: data.latitude, longitude: data.longitude, radius: 1000 })
      .set("Authorization", auth(visitor)).expect(200)
      .expect(({ body }) => expect(body.data.events).toEqual(expect.arrayContaining([expect.objectContaining(cover)])));

    const update = (userId: string) => request(app).put(`${events}/${id}`).set("Authorization", auth(userId))
      .field("event", "{}").attach("image", png, "cover.png");
    await update(visitor).expect(403);
    expect(upload).toHaveBeenCalledTimes(1);
    await update(owner).expect(200).expect(({ body }) => expect(body.imageUrl).toBe(second.secureUrl));
    expect(remove).toHaveBeenCalledWith(first.publicId, id);
    await request(app).delete(`${events}/${id}`).set("Authorization", auth(owner)).expect(204);
    expect(remove).toHaveBeenCalledWith(second.publicId, id);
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
    ["zero coordinates", { latitude: 0, longitude: 0 }],
    ["provider written directly", { geocodingProvider: "georef" }],
    ["unknown source", { locationSource: "gps" }],
    ["missing end date", { endDate: undefined }],
    ["invalid end date", { endDate: "tomorrow" }],
    ["end before start", { endDate: daysFromNow(0) }],
    ["equal dates", { startDate: equalDate, endDate: equalDate }],
    ["completed event", { startDate: daysFromNow(-2), endDate: daysFromNow(-1) }],
  ])("rejects %s", async (_case, fields) => {
    expect((await createEvent(fields)).status).toBe(422);
  });

  it("persists the Geoapify identifier and requires the coordinates the organizer confirmed", async () => {
    const place = {
      placeId: "geoapify:abc123", geocodingProvider: "geoapify", location: "Bulevar Gálvez 1150, Santa Fe",
      city: "Santa Fe", province: "Santa Fe", countryCode: "AR", timezone: "America/Argentina/Buenos_Aires",
      latitude: -31.6381, longitude: -60.6902, precision: "approximate" as const,
    };
    const resolve = jest.spyOn(GeoapifyProvider.prototype, "resolve").mockResolvedValue(place);
    const body = {
      title: "Festival", startDate: daysFromNow(1), endDate: daysFromNow(4), venueName: "Estación Belgrano",
      locationSource: "geocoded", locationConfirmed: true, placeId: place.placeId,
    };
    const submit = (fields: Record<string, unknown> = {}) =>
      request(app).post(events).set("Authorization", auth(owner)).send({ ...body, ...fields });
    expect((await submit()).status).toBe(422);
    expect(resolve).not.toHaveBeenCalled();
    expect((await submit({ confirmedCoordinates: { latitude: -31.6, longitude: -60.7 } })).status).toBe(409);
    const response = await submit({
      confirmedCoordinates: { latitude: place.latitude, longitude: place.longitude },
    });
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      locationSource: "geocoded", location: place.location, placeId: place.placeId, geocodingProvider: "geoapify",
      latitude: place.latitude, longitude: place.longitude, venueName: "Estación Belgrano",
    });
  });

  it("atomically limits Geoapify credits and resets the counter at the UTC day boundary", async () => {
    await sequelize.query("TRUNCATE geocoding_usage");
    jest.replaceProperty(config, "geocodingDailyLimit", 2);
    jest.replaceProperty(config, "geocodingRequestsPerSecond", 4);
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => reserveGeoapifyCredit()));
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(2);
    expect(results.every((result) =>
      result.status === "fulfilled" || result.reason.output.statusCode === 429)).toBe(true);
    await sequelize.query("UPDATE geocoding_usage SET usage_day = usage_day - 1, usage_second = 0");
    await expect(reserveGeoapifyCredit()).resolves.toBeUndefined();

    jest.replaceProperty(config, "geocodingDailyLimit", 2000);
    jest.replaceProperty(config, "geocodingRequestsPerSecond", 1);
    await sequelize.query("UPDATE geocoding_usage SET usage_second = usage_second + 60");
    await expect(reserveGeoapifyCredit()).rejects.toMatchObject({ output: { statusCode: 429 } });
  });

  it("stores a server-resolved place and lets the owner replace it with a manual pin during a provider outage", async () => {
    jest.replaceProperty(config, "georefEnabled", true)
    jest.replaceProperty(config, "geocodingProvider", "georef");
    const fetch = jest.spyOn(globalThis, "fetch").mockImplementation(async () =>
      Response.json({ direcciones: [georefAddress()] }),
    );
    const selection = await request(app).get("/api/places/search").set("Authorization", auth(owner))
      .query({ address: "Urquiza 400", city: "Rosario", province: "Santa Fe" });
    const { placeId } = selection.body.results[0];
    const fields = { title: "Festival", startDate: daysFromNow(1), endDate: daysFromNow(4) };
    const submit = (locationFields: Record<string, unknown>) =>
      request(app).post(events).set("Authorization", auth(owner)).send({ ...fields, ...locationFields });

    const selected = { placeId, locationSource: "geocoded", locationConfirmed: true };
    expect((await submit({ ...selected, locationConfirmed: false })).status).toBe(422);
    expect((await submit({ ...selected, latitude: 23 })).status).toBe(422);
    expect((await submit({ ...selected, placeId: placeId.replace("8208416001280", "8208416001290") })).status).toBe(404);
    const created = await submit({ ...selected, venueName: "Festival venue" });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({
      placeId, locationSource: "geocoded", geocodingProvider: "georef", venueName: "Festival venue",
      location: "URQUIZA 400, Rosario, Santa Fe", latitude: -32.932417, longitude: -60.688217,
      city: "Rosario", province: "Santa Fe", countryCode: "AR", timezone: "America/Argentina/Buenos_Aires",
    });

    const path = `${events}/${created.body.eventId}`;
    fetch.mockImplementation(async () => new Response(null, { status: 503 }));
    expect((await submit(selected)).status).toBe(503);
    const put = (body: Record<string, unknown>, userId = owner) =>
      request(app).put(path).set("Authorization", auth(userId)).send(body);
    fetch.mockClear();
    expect((await put(selected, visitor)).status).toBe(403);
    expect((await put({ title: "Updated festival" })).body).toMatchObject({ placeId });
    expect((await put({ location: "Otro lugar" })).status).toBe(422);
    const manual = {
      locationSource: "manual", locationConfirmed: true, location: "Nansen 255, Rosario, Santa Fe",
      city: "Rosario", province: "Santa Fe", countryCode: "AR", timezone: "America/Argentina/Buenos_Aires",
      latitude: -32.9, longitude: -60.7,
    };
    expect((await put({ ...manual, timezone: "Unknown/Zone" })).status).toBe(422);
    const updated = await put(manual);
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({
      location: manual.location, latitude: manual.latitude, longitude: manual.longitude,
      city: manual.city, province: manual.province, countryCode: manual.countryCode, timezone: manual.timezone,
      locationSource: "manual", placeId: null, geocodingProvider: null,
    });
    expect(updated.body).not.toHaveProperty("locationConfirmed");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("creates and partially updates a confirmed map pin without a country code", async () => {
    const { location, latitude, longitude } = validEvent();
    const pin = {
      location, latitude, longitude, locationSource: "manual", locationConfirmed: true,
      city: "Buenos Aires", province: "Buenos Aires", timezone: "America/Argentina/Buenos_Aires",
    };
    const created = await createEvent(pin);
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ countryCode: null, latitude, longitude });

    const path = `${events}/${created.body.eventId}`;
    const put = (body: Record<string, unknown>, userId = owner) =>
      request(app).put(path).set("Authorization", auth(userId)).send(body);
    expect((await put({ title: "Unauthorized change", ...pin }, visitor)).status).toBe(403);
    expect((await put({ ...pin, latitude: -91 })).status).toBe(422);

    const changed = await put({ ...pin, latitude: -34.61 });
    expect(changed.status).toBe(200);
    expect(changed.body).toMatchObject({
      title: created.body.title, startDate: created.body.startDate, endDate: created.body.endDate,
      countryCode: null, latitude: -34.61, longitude,
    });

    expect((await put({ ...pin, countryCode: "AR" })).body.countryCode).toBe("AR");
    expect((await put({ ...pin, location: "Nuevo nombre" })).body.countryCode).toBe("AR");
    expect((await put({ ...pin, latitude: -34.61 })).body.countryCode).toBeNull();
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
    expect(detail.body).toMatchObject({interestCount:2,isInterested:true});
    expect(detail.body).not.toHaveProperty("InterestedUsers");
    expect((await request(app).get(`${events}/${hiddenId}`).set("Authorization", auth(visitor))).status).toBe(404);
    expect((await request(app).get(`${events}/${hiddenId}`).set("Authorization", auth(owner))).status).toBe(200);
    expect((await request(app).get(`${events}?page=0`)).status).toBe(400);
    expect((await request(app).get(`${events}/invalid`).set("Authorization", auth(owner))).status).toBe(400);
    expect((await request(app).get(`${events}/${visibleId}`)).status).toBe(200);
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
    expect(renamed.body).toMatchObject({
      location: null, latitude: null, longitude: null, endDate: null,
      locationSource: null, venueName: null, city: null, province: null,
      countryCode: null, placeId: null, geocodingProvider: null, timezone: null,
    });
    expect((await put({ startDate: daysFromNow(-10) })).status).toBe(422);
    expect((await put({ endDate: daysFromNow(-6) })).status).toBe(200);

    await expect(sequelize.query(`
      INSERT INTO events (event_id, user_id, title, start_date, created_at, updated_at)
      VALUES ($1, $2, 'Invalid insert', now(), now(), now())
    `, { bind: [randomUUID(), owner] })).rejects.toMatchObject({
      parent: { code: "23514" },
    });
  });

  it("applies the exact UTC start and end boundaries and keeps a multi-day event visible", async () => {
    // US daylight saving starts on this date. The window still spans exactly 24 elapsed hours.
    const now = Date.parse("2027-03-14T09:30:00Z");
    const clock = jest.spyOn(Date, "now").mockReturnValue(now);
    const boundary = await insertEvent({ startDate: new Date(now + 24 * hour), endDate: new Date(now + 26 * hour) });
    const afterBoundary = await insertEvent({ startDate: new Date(now + 24 * hour + 1), endDate: new Date(now + 26 * hour) });
    const later = await insertEvent({ startDate: new Date(now + 25 * hour), endDate: new Date(now + 26 * hour) });
    const festival = await insertEvent({ startDate: new Date(now), endDate: new Date(now + 72 * hour) });
    const ended = await insertEvent({ endDate: new Date(now) });
    await insertEvent({ startDate: new Date(now - 2 * hour), endDate: new Date(now - hour) });

    const nearbyIds = async () => (await eventService.getNearbyEvents(origin, visitor)).map(({ eventId }) => eventId);
    expect((await nearbyIds()).sort()).toEqual([boundary.eventId, festival.eventId].sort());

    const tab = await request(app).get(events);
    expect(tab.status).toBe(200);
    expect(tab.body.count).toBe(4);
    expect(tab.body.rows.map(({ eventId }: { eventId: string }) => eventId).sort())
      .toEqual([boundary.eventId, afterBoundary.eventId, later.eventId, festival.eventId].sort());

    for (const elapsed of [0, 24 * hour, 48 * hour, 72 * hour - 1]) {
      clock.mockReturnValue(now + elapsed);
      expect(await nearbyIds()).toContain(festival.eventId);
    }
    clock.mockReturnValue(now + 72 * hour);
    expect(await nearbyIds()).toEqual([]);
    const all = await request(app).get(events).query({ all: true });
    expect(all.body).toEqual([]);
    expect((await request(app).get(`${events}/${ended.eventId}`).set("Authorization", auth(owner))).status).toBe(200);
  });

  it("applies privacy, valid coordinates and distance before the Radar limit", async () => {
    const ended = { startDate: new Date(Date.now() - 2 * hour), endDate: new Date(Date.now() - hour) };
    await Event.bulkCreate(Array.from({ length: 51 }, (_, index) => ({
      ...ended, userId: owner, title: `Ended ${index}`, latitude: 0, longitude: 0, location: "Venue",
    })));
    const distant = await insertEvent({ longitude: 0.027, price: 12.34 });
    const hidden = await insertEvent({ isPublic: false });
    await insertEvent({ longitude: 0.055 });

    await sequelize.transaction(async (transaction) => {
      await sequelize.query("ALTER TABLE events DISABLE TRIGGER radar_validate_event_write", { transaction });
      await sequelize.query(`
        INSERT INTO events (event_id, user_id, title, latitude, longitude, start_date, end_date, created_at, updated_at)
        VALUES
          ($1, $4, 'Missing coordinate', NULL, 0, now(), now() + interval '1 hour', now(), now()),
          ($2, $4, 'Far out of range', 360, 0, now(), now() + interval '1 hour', now(), now()),
          ($3, $4, 'NaN', 'NaN', 0, now(), now() + interval '1 hour', now(), now())
      `, { bind: [randomUUID(), randomUUID(), randomUUID(), owner], transaction });
      await sequelize.query("ALTER TABLE events ENABLE TRIGGER radar_validate_event_write", { transaction });
    });

    expect(await eventService.getNearbyEvents({ ...origin, radius: 2000 }, visitor)).toEqual([]);
    const results = await eventService.getNearbyEvents(origin, visitor);
    expect(results.map(({ eventId }) => eventId)).toEqual([distant.eventId]);
    expect(results[0].toJSON()).toMatchObject({
      latitude: 0, longitude: 0.027, price: 12.34, distance: expect.any(Number),
    });
    expect(Number(results[0].get("distance"))).toBeCloseTo(3005.63, 1);
    const ownerResults = await eventService.getNearbyEvents(origin, owner);
    expect(ownerResults.map(({ eventId }) => eventId)).toEqual([hidden.eventId, distant.eventId]);

    const shorterRadius = await request(app).get(events).query({ ...origin, radius: 2000 });
    expect(shorterRadius.body).toEqual({ count: 0, rows: [] });
    const geo = await request(app).get(events).query({ ...origin, all: true });
    expect(geo.status).toBe(200);
    expect(geo.body.map(({ eventId }: { eventId: string }) => eventId)).toEqual([distant.eventId]);
  });

  it("keeps filters and stable distance order across pages, count and all=true", async () => {
    const firstId = "00000000-0000-4000-8000-000000000001";
    const secondId = "00000000-0000-4000-8000-000000000002";
    await insertEvent({ eventId: secondId });
    await insertEvent({ eventId: firstId });
    const farther = await insertEvent({ longitude: 0.027, startDate: new Date(Date.now() + 25 * hour), endDate: new Date(Date.now() + 26 * hour) });
    const hidden = await insertEvent({ isPublic: false });
    await insertEvent({ longitude: 0.06 });
    await insertEvent({ category: "sports" });
    await insertEvent({ endDate: new Date(Date.now() - 1) });

    for (const userId of [visitor, thirdUser]) {
      expect((await request(app).post(`${events}/${firstId}/interest`).set("Authorization", auth(userId))).status).toBe(204);
    }

    const query = { ...origin, category: "music", limit: 1 };
    const firstPage = await request(app).get(events).query(query);
    expect(firstPage.status).toBe(200);
    expect(firstPage.body).toMatchObject({
      count: 3, rows: [{ eventId: firstId }],
    });
    expect(firstPage.body.rows[0].interestCount).toBe(2);
    expect(firstPage.body.rows[0]).not.toHaveProperty("InterestedUsers");
    const secondPage = await request(app).get(events).query({ ...query, page: 2 });
    expect(secondPage.body).toMatchObject({ count: 3, rows: [{ eventId: secondId }] });
    const emptyPage = await request(app).get(events).query({ ...query, page: 4 });
    expect(emptyPage.body).toEqual({ count: 3, rows: [] });

    const all = await request(app).get(events).query({ ...query, all: true });
    expect(all.body.map(({ eventId }: { eventId: string }) => eventId)).toEqual([firstId, secondId, farther.eventId]);
    const own = await request(app).get(events).set("Authorization", auth(owner)).query({ ...query, all: true });
    expect(own.body).toHaveLength(4);
    expect(own.body).toEqual(expect.arrayContaining([expect.objectContaining({ eventId: hidden.eventId })]));
    const categoryOnly = await request(app).get(events).query({ category: "sports" });
    expect(categoryOnly.body).toMatchObject({ count: 1, rows: [{ category: "sports" }] });
  });

  it.each([
    { latitude: 0 },
    { longitude: 0, radius: 5000 },
    { latitude: 0, longitude: 0 },
    { ...origin, radius: "" },
    { ...origin, latitude: 91 },
    { ...origin, longitude: "Infinity" },
    { ...origin, radius: 0 },
  ])("rejects invalid geographic queries %j", async (query) => {
    expect((await request(app).get(events).query(query)).status).toBe(400);
  });

  it("uses the requested origin and plan radius for Radar and the Events tab", async () => {
    const event = await insertEvent({ longitude: 0.027 });
    await sequelize.query(`
      UPDATE users SET last_latitude = 20, last_longitude = 20 WHERE user_id = $1;
    `, { bind: [owner] });
    await sequelize.query(`
      UPDATE users SET last_latitude = 0, last_longitude = 0.027, is_visible = true, is_verified = true
      WHERE user_id = $1;
    `, { bind: [visitor] });
    await sequelize.query("INSERT INTO profiles (profile_id, user_id) VALUES ($1, $2)", { bind: [randomUUID(), visitor] });
    await sequelize.query("INSERT INTO signals (signal_id, sender_id, created_at) VALUES ($1, $2, now())", { bind: [randomUUID(), visitor] });
    await sequelize.query(`
      INSERT INTO subscriptions (subscription_id, user_id, plan_id, status, start_date, end_date, created_at, updated_at)
      SELECT $1, $2, subscription_plan_id, 'active', now() - interval '1 day', now() + interval '1 day', now(), now()
      FROM subscription_plans WHERE name = 'Free'
    `, { bind: [randomUUID(), owner] });

    await sequelize.query("UPDATE users SET is_visible=true,is_verified=true WHERE user_id=$1",{bind:[owner]});
    const radarQuery = (radius: number) => request(app).get(radar).set("Authorization", auth(owner)).query({ ...origin, radius });
    const remoteOrigin = await radarQuery(5000);
    expect(remoteOrigin.body.data).toMatchObject({ events: [{ eventId: event.eventId }], users: [], signals: [] });
    await request(app).patch("/api/users/location").set("Authorization", auth(owner)).send(origin).expect(200);
    expect((await radarQuery(2000)).body.data).toEqual({ events: [], users: [], signals: [],total:0 });
    const nearby = await radarQuery(5000);
    expect(nearby.status).toBe(200);
    expect(nearby.body.data).toMatchObject({
      events: [{ eventId: event.eventId, distance: expect.any(Number) }],
      users: [{ userId: visitor, sector:"E", distanceBand:{min:3000,max:4000} }],
      signals: [{ senderId: visitor, sector:"E", rank:expect.any(Number) }],
    });
    expect((await radarQuery(10_000)).status).toBe(200);
    expect((await radarQuery(10_001)).status).toBe(403);
    const geoList = (radius: number) => request(app).get(events).set("Authorization", auth(owner)).query({ ...origin, radius, all: true });
    expect((await geoList(10_001)).status).toBe(403);
    expect((await request(app).get(events).query({ ...origin, radius: 10_001 })).status).toBe(403);

    await sequelize.query(`
      UPDATE subscriptions SET plan_id = (SELECT subscription_plan_id FROM subscription_plans WHERE name = 'Radar Plus')
      WHERE user_id = $1
    `, { bind: [owner] });
    expect((await radarQuery(30_000)).status).toBe(200);
    expect((await radarQuery(30_001)).status).toBe(403);
    expect((await geoList(30_000)).status).toBe(200);
    await sequelize.query("UPDATE subscriptions SET end_date = now() WHERE user_id = $1", { bind: [owner] });
    expect((await radarQuery(10_001)).status).toBe(403);
  });
});

async function createPlans() {
  await sequelize.query(`
    UPDATE subscription_plans SET features = jsonb_set(features, '{canCreateEvents}', 'false')
    WHERE name IN ('Free', 'Radar Plus')
  `);
  const migration = await import("../migrations/20261207120000-enable-event-creation-for-plans") as unknown as Migration;
  const queryInterface = sequelize.getQueryInterface();
  await migration.up(queryInterface, DataTypes);
  await migration.up(queryInterface, DataTypes);
  const [rows] = await sequelize.query("SELECT name, features FROM subscription_plans ORDER BY name");
  return rows;
}

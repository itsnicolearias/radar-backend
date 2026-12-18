import { randomUUID } from "node:crypto";
import type { Client } from "pg";
import bcrypt from "bcrypt";
import { DataTypes, type QueryInterface } from "sequelize";
import request from "supertest";
import app from "../app";
import { RADAR_EVENT_OWNER_EMAIL, RADAR_EVENT_OWNER_ID } from "../constants/account.constants";
import addEventGeocoding from "../migrations/20261207122000-add-event-geocoding";
import validateEventGeocoding from "../migrations/20261207123000-validate-event-geocoding";
import moderationMigration from "../migrations/20261208120000-add-official-event-metadata";
import accountTypeMigration from "../migrations/20261208121000-add-user-account-type";
import coversMigration from "../migrations/20261215120000-add-event-cover-cloudinary-id";
import schedulesMigration from "../migrations/20261209120000-add-event-schedules";
import observationsMigration from "../migrations/20261208122000-add-municipal-event-observations";
import type { SourceEvent } from "../interfaces/event-source-adapter.interface";
import { runStoredImport } from "../services/event-import/event-import.postgres";
import seedRadar from "../seeders/20261208121500-create-radar-institutional-account";
import { createConnection } from "../services/connection.service";
import { sendMessage } from "../services/message.service";
import signalService from "../services/signal.service";
import { Connection, Event, EventInterest, Profile, sequelize, Signal, Subscription, SubscriptionPlan, User } from "../models";
import * as geocoding from "../services/geocoding/geocoding.service";
import { config } from "../config/config";
import { generateToken } from "../utils/jwt";

type Migration = { up: (_queryInterface: QueryInterface) => Promise<void> };

const baseEventMigrations = [
  jest.requireActual<Migration>("../migrations/20251031033621-create-events-table"),
  jest.requireActual<Migration>("../migrations/20251031033632-create-event-interests-table"),
];

const schema = `imported_events_${randomUUID().replace(/-/g, "")}`;
const admin = "/api/admin/events";
const events = "/api/events";
const coords = { latitude: -34.6037, longitude: -58.3816 };
const radar = `/api/radar/nearby?latitude=${coords.latitude}&longitude=${coords.longitude}&radius=1000`;
const previousModeratorIds = process.env.RADAR_EVENT_ADMIN_USER_IDS;
const legacyEventId = randomUUID();
const hour = 60 * 60 * 1000;
const personalPassword = "test-personal-password";

function importData() {
  return {
    sourceType: "official",
    sourceName: "Agenda cultural",
    sourceUrl: "https://example.org/eventos/cine?edicion=1",
    externalId: randomUUID(),
    organizerName: "Centro Cultural",
    title: "Ciné al aire libre",
    location: "Plaza, Central",
    startDate: new Date(Date.now() + hour).toISOString(),
    endDate: new Date(Date.now() + 3 * hour).toISOString(),
    ...coords,
  };
}

async function createUser(email: string, isVerified = true) {
  return User.create({
    firstName: "Radar",
    lastName: "Pruebas",
    email,
    passwordHash: "unused-in-event-tests",
    isVerified,
    isVisible: false,
    invisibleMode: false,
    lastLatitude: coords.latitude,
    lastLongitude: coords.longitude,
  });
}

function bearer(user: Pick<User, "userId" | "email" | "firstName">) {
  return `Bearer ${generateToken({ userId: user.userId, email: user.email, firstName: user.firstName })}`;
}

describe("Official and external event moderation", () => {
  let moderator: string;
  let regular: string;
  let regularUserId: string;
  let unverified: string;

  beforeAll(async () => {
    sequelize.addHook("afterConnect", async (client: Client) => {
      await client.query(`SET search_path TO "${schema}", public`);
    });
    await sequelize.query("CREATE EXTENSION IF NOT EXISTS postgis WITH SCHEMA public");
    await sequelize.query(`CREATE SCHEMA "${schema}"`);
    await User.schema(schema).sync();
    await Profile.schema(schema).sync();
    await SubscriptionPlan.schema(schema).sync();
    await Subscription.schema(schema).sync();
    await Signal.schema(schema).sync();
    await Connection.schema(schema).sync();
    const queryInterface = sequelize.getQueryInterface();
    for (const migration of baseEventMigrations) {
      await migration.up(queryInterface);
    }

    await queryInterface.addColumn({ tableName: "events", schema }, "category", {
      type: DataTypes.STRING,
    });

    const modUser = await createUser("moderator@example.org");
    const regularUser = await createUser("regular@example.org");
    await regularUser.update({ passwordHash: await bcrypt.hash(personalPassword, 4) });
    const unverifiedUser = await createUser("unverified@example.org", false);
    process.env.RADAR_EVENT_ADMIN_USER_IDS = `${modUser.userId}, ${unverifiedUser.userId}`;
    moderator = bearer(modUser);
    regular = bearer(regularUser);
    regularUserId = regularUser.userId;
    await Profile.create({ userId: regularUserId });
    unverified = bearer(unverifiedUser);

    const now = new Date();
    await queryInterface.bulkInsert("events", [{
      event_id: legacyEventId,
      user_id: regularUser.userId,
      start_date: new Date(Date.now() - 2 * hour),
      title: "Legacy event",
      created_at: now,
      updated_at: now,
    }]);

    await jest.requireActual<Migration>("../migrations/20261207121000-guard-event-writes").up(queryInterface);
    await addEventGeocoding.up(queryInterface, DataTypes);
    await validateEventGeocoding.up(queryInterface);
    await moderationMigration.up(queryInterface);
    await queryInterface.removeColumn({ tableName: "users", schema }, "account_type");
    await sequelize.query("ALTER TABLE users ALTER COLUMN password_hash SET NOT NULL");
    await accountTypeMigration.up(queryInterface);
    await observationsMigration.up(queryInterface);
    await schedulesMigration.up(queryInterface);
    await (await import("../migrations/20261214110000-agenda")).default.up(queryInterface);
    await sequelize.query("ALTER TABLE users DROP COLUMN session_version, DROP COLUMN onboarding_completed_at");
    await (await import("../migrations/20261214111000-account-presence")).default.up(queryInterface);
    await coversMigration.up(queryInterface);
    await seedRadar.up(queryInterface);
    await seedRadar.up(queryInterface);
  }, 30000);

  afterAll(async () => {
    if (previousModeratorIds === undefined) {
      delete process.env.RADAR_EVENT_ADMIN_USER_IDS;
    } else {
      process.env.RADAR_EVENT_ADMIN_USER_IDS = previousModeratorIds;
    }
    try {
      await sequelize.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
    } finally {
      await sequelize.close();
    }
  });

  async function importDraft(data: Record<string, unknown> = importData()) {
    const response = await request(app).post(`${admin}/import`)
      .set("Authorization", moderator).send(data);
    expect(response.status).toBe(201);
    return response.body.event.eventId as string;
  }

  it("backfills legacy events and protects all administrative operations", async () => {
    const legacy = await request(app).get(`${events}/${legacyEventId}`).set("Authorization", regular);
    expect(legacy.body).toMatchObject({ sourceType: "user", publicationStatus: "published" });

    await request(app).get(`${admin}/drafts`).expect(401);
    await request(app).get(`${admin}/drafts`).set("Authorization", unverified).expect(403);
    await request(app).post(`${admin}/import`).set("Authorization", regular).send(importData()).expect(403);
    await request(app).post(`${admin}/${legacyEventId}/approve`)
      .set("Authorization", moderator).send({ sourceVerified: true }).expect(404);

    await request(app).put(`${events}/${legacyEventId}`).set("Authorization", regular)
      .send({ title: "Legacy event", publicationStatus: "cancelled" }).expect(200);
    const { startDate, endDate, location } = importData();
    const created = await request(app).post(events).set("Authorization", regular)
      .send({ title: "Community", startDate, endDate, location, ...coords, isPublic: false, sourceType: "official" })
      .expect(201);
    expect(created.body).toMatchObject({ sourceType: "user", publicationStatus: "published", isPublic: false });
    expect((await request(app).get(events).expect(200)).body.rows.map((row: { eventId: string }) => row.eventId))
      .not.toContain(created.body.eventId);
    await request(app).delete(`${events}/${created.body.eventId}`).set("Authorization", regular).expect(204);
  });

  it("keeps institutional accounts credential-free, out of Radar, and outside social interactions", async () => {
    const owner = await User.findByPk(RADAR_EVENT_OWNER_ID, { rejectOnEmpty: true });
    expect(owner).toMatchObject({
      accountType: "institutional", passwordHash: null, emailVerificationToken: null,
      isVisible: false, lastLatitude: null, lastLongitude: null, lastSeenAt: null,
    });
    expect(await User.count({ where: { email: RADAR_EVENT_OWNER_EMAIL } })).toBe(1);
    expect(await Subscription.count({ where: { userId: owner.userId } })).toBe(0);
    expect(await Profile.count({ where: { userId: owner.userId } })).toBe(0);
    expect(await User.findByPk(regularUserId)).toMatchObject({ accountType: "personal" });
    await expect(sequelize.query("UPDATE users SET last_latitude = 1 WHERE user_id = $1", {
      bind: [owner.userId],
    })).rejects.toThrow();

    await request(app).post("/api/auth/login")
      .send({ email: "regular@example.org", password: personalPassword }).expect(200);
    const rejectedLogin = await request(app).post("/api/auth/login")
      .send({ email: "missing@example.org", password: "test-password" }).expect(400);
    await request(app).post("/api/auth/login")
      .send({ email: RADAR_EVENT_OWNER_EMAIL, password: "test-password" })
      .expect(rejectedLogin.status).expect(rejectedLogin.body);
    await request(app).post("/api/auth/register").send({
      email: RADAR_EVENT_OWNER_EMAIL.toUpperCase(), password: "password123", firstName: "Radar", lastName: "Institucional",
    }).expect(400).expect({ success: false, code:"CONFLICT", message: "Email already registered" });
    await request(app).post("/api/auth/resend-verification")
      .send({ email: RADAR_EVENT_OWNER_EMAIL }).expect(400).expect({ success: false, code:"BAD_REQUEST", message: "User not found" });
    process.env.RADAR_EVENT_ADMIN_USER_IDS += `,${owner.userId}`;
    await request(app).get(`${admin}/drafts`).set("Authorization", bearer(owner)).expect(401);
    await request(app).get(`${events}/${legacyEventId}`).set("Authorization", bearer(owner)).expect(401);
    await request(app).post("/api/signals/send").set("Authorization", bearer(owner)).send({ note: "Hello" }).expect(401);

    await request(app).get(radar).set("Authorization", regular).expect(200).expect((response) => {
      expect(response.body.data.users.map(({ userId }: { userId: string }) => userId)).not.toContain(owner.userId);
    });
    await request(app).post("/api/connections").set("Authorization", regular)
      .send({ receiverId: owner.userId }).expect(400).expect({ success: false, code:"BAD_REQUEST", message: "Receiver not found" });
    await request(app).post("/api/messages").set("Authorization", regular)
      .send({ receiverId: owner.userId, content: "Hello" }).expect(400)
      .expect({ success: false, code:"BAD_REQUEST", message: "Receiver not found" });
    await request(app).post("/api/profile/views").set("Authorization", regular)
      .send({ viewedId: owner.userId }).expect(400).expect({ success: false, code:"BAD_REQUEST", message: "Viewed user not found" });
    await expect(createConnection(owner.userId, { receiverId: regularUserId })).rejects.toThrow("Sender not found");
    await expect(sendMessage(owner.userId, { receiverId: regularUserId, content: "Hello" })).rejects.toThrow("Sender not found");
    await expect(signalService.createSignal(owner.userId)).rejects.toThrow("User not found");

    await request(app).patch("/api/users").set("Authorization", regular)
      .send({ firstName: "Personal", accountType: "institutional" }).expect(200);
    await request(app).patch("/api/profile").set("Authorization", regular)
      .send({ User: { lastName: "Actualizado", accountType: "institutional" } }).expect(200);
    expect(await User.findByPk(regularUserId)).toMatchObject({
      firstName: "Personal", lastName: "Actualizado", accountType: "personal",
    });
  });

  it("deduplicates concurrent imports by case-insensitive source and preserves provenance", async () => {
    const data = importData();
    const [first, second] = await Promise.all([
      request(app).post(`${admin}/import`).set("Authorization", moderator).send(data),
      request(app).post(`${admin}/import`).set("Authorization", moderator)
        .send({ ...data, sourceName: "  AGENDA CULTURAL  " }),
    ]);
    expect([first.status, second.status].sort()).toEqual([200, 201]);
    expect(first.body.event.eventId).toBe(second.body.event.eventId);
    expect(first.body.event).toMatchObject({
      userId: RADAR_EVENT_OWNER_ID,
      organizerName: data.organizerName,
      sourceUrl: data.sourceUrl,
      publicationStatus: "draft",
    });
    expect(await Event.count({ where: { externalId: data.externalId } })).toBe(1);
    await request(app).post(`${admin}/${first.body.event.eventId}/reject`)
      .set("Authorization", moderator).expect(200);
    const retried = await request(app).post(`${admin}/import`)
      .set("Authorization", moderator).send(data).expect(200);
    expect(retried.body.event.publicationStatus).toBe("rejected");
    await request(app).get(`${events}/${first.body.event.eventId}`).set("Authorization", regular).expect(404);
  });

  it("requires human verification, duplicate review and image reuse permission", async () => {
    const data = { ...importData(), title: "Música en vivo", imageUrl: "https://example.org/photo.jpg" };
    const id = await importDraft(data);
    const matching = await importDraft({
      ...data,
      title: "  MUSICA en vivo ",
      location: "Plaza central",
      sourceName: "Otro medio",
      sourceType: "external",
    });
    const approval = `${admin}/${id}/approve`;

    const drafts = await request(app).get(`${admin}/drafts`).set("Authorization", moderator).expect(200);
    const draft = drafts.body.rows.find((row: { event: { eventId: string } }) => row.event.eventId === id);
    expect(draft.possibleDuplicates).toEqual([expect.objectContaining({ eventId: matching })]);

    await request(app).post(approval).set("Authorization", moderator).send({}).expect(400);
    await request(app).post(approval).set("Authorization", moderator).send({ sourceVerified: true }).expect(400);
    await request(app).post(approval).set("Authorization", moderator)
      .send({ sourceVerified: true, imageReuseAuthorized: true }).expect(409);
    const published = await request(app).post(approval).set("Authorization", moderator)
      .send({ sourceVerified: true, imageReuseAuthorized: true, reviewedDuplicateIds: [matching] }).expect(200);
    expect(published.body).toMatchObject({ publicationStatus: "published", imageAuthorized: true, lastVerifiedAt: expect.any(String) });

    await request(app).patch(`${admin}/${id}`).set("Authorization", moderator)
      .send({ imageUrl: null }).expect(200);
    const revised = await Event.findByPk(id);
    expect(revised).toMatchObject({ publicationStatus: "draft", imageUrl: null, lastVerifiedAt: null });

    await request(app).post(`${admin}/${matching}/reject`).set("Authorization", moderator).expect(200);
    await request(app).post(approval).set("Authorization", moderator).send({ sourceVerified: true }).expect(200);
  });

  it("filters public routes and Radar by status, date and location while retaining interests", async () => {
    const data = { ...importData(), title: "Feria gastronómica" };
    const id = await importDraft({ ...data, endDate: undefined });
    const publicUrl = `${events}/${id}`;
    const approval = `${admin}/${id}/approve`;

    const eventIdsInRadar = async (url = radar) => {
      const response = await request(app).get(url).set("Authorization", regular).expect(200);
      return response.body.data.events.map((event: { eventId: string }) => event.eventId);
    };
    expect(await eventIdsInRadar()).not.toContain(id);
    await request(app).get(publicUrl).set("Authorization", regular).expect(404);
    await request(app).post(`${publicUrl}/interest`).set("Authorization", regular).expect(404);

    await request(app).patch(`${admin}/${id}`).set("Authorization", moderator)
      .send({ endDate: data.startDate }).expect(200);
    await request(app).post(approval).set("Authorization", moderator).send({ sourceVerified: true }).expect(400);
    await request(app).patch(`${admin}/${id}`).set("Authorization", moderator)
      .send({ endDate: data.endDate }).expect(200);
    await request(app).post(approval).set("Authorization", moderator).send({ sourceVerified: true }).expect(200);
    const expired = await importDraft({
      ...importData(),
      startDate: new Date(Date.now() - 2 * hour).toISOString(),
      endDate: new Date(Date.now() - hour).toISOString(),
    });
    await request(app).post(`${admin}/${expired}/approve`)
      .set("Authorization", moderator).send({ sourceVerified: true }).expect(200);

    const nearby = await eventIdsInRadar();
    expect(nearby).toContain(id);
    expect(nearby).not.toContain(expired);
    expect(await eventIdsInRadar("/api/radar/nearby?latitude=0&longitude=0&radius=1000")).not.toContain(id);
    const visible = await request(app).get(publicUrl).set("Authorization", regular).expect(200);
    expect(visible.body).toMatchObject({
      userId: RADAR_EVENT_OWNER_ID,
      organizerName: data.organizerName,
      Organizer: null,
    });
    await request(app).put(publicUrl).set("Authorization", moderator).send({ title: "Altered" }).expect(404);
    await request(app).delete(publicUrl).set("Authorization", regular).expect(404);

    await request(app).post(`${publicUrl}/interest`).set("Authorization", regular).expect(204);
    const interest = await request(app).get(`${publicUrl}/interest`).set("Authorization", regular).expect(200);
    expect(interest.body.InterestedUsers).toHaveLength(1);
    await request(app).post(`${admin}/${id}/cancel`).set("Authorization", moderator).expect(200);
    expect(await eventIdsInRadar()).not.toContain(id);
    expect((await request(app).get(events).expect(200)).body.rows.map((row: { eventId: string }) => row.eventId))
      .not.toContain(id);
    expect((await request(app).get(`${events}?all=true`).expect(200)).body.map((row: { eventId: string }) => row.eventId))
      .not.toContain(id);
    await request(app).get(`${publicUrl}/interest`).set("Authorization", regular).expect(404);
    expect(await EventInterest.count({ where: { eventId: id } })).toBe(1);
    expect(await Event.findByPk(id)).toMatchObject({ publicationStatus: "cancelled" });
    await request(app).delete(`${publicUrl}/interest`).set("Authorization", regular).expect(204);

    await expect(seedRadar.down(sequelize.getQueryInterface())).rejects
      .toThrow("Cannot remove the Radar account while it owns events");
    await expect(moderationMigration.down(sequelize.getQueryInterface())).rejects
      .toThrow("Cannot roll back event moderation while imported events exist");
    expect(await Event.findByPk(id)).toMatchObject({ publicationStatus: "cancelled" });
  });

  it("stores a municipal observation once in BE-04 and cancels on explicit source evidence without losing moderator edits", async () => {
    const data = { ...importData(), sourceUrl: "https://example.org/agenda-revision-municipal" };
    const sourceName = "santa-fe-agenda";
    const candidate: SourceEvent = {
      title: data.title,
      originalUrl: data.sourceUrl,
      externalId: data.externalId,
      venue: data.location,
      start: data.startDate,
      end: data.endDate,
      timing: "continuous",
    };
    const differentSource = await importDraft({ ...data, sourceName: "Agenda de referencia", sourceUrl: "https://example.org/agenda-alternativa" });
    let observed = candidate;
    const source = { id: sourceName, list: async () => ({ events: [observed], warnings: [] }) };

    expect(await runStoredImport([source])).toMatchObject({ totals: { new: 1 } });
    const { body: { rows } } = await request(app).get(`${admin}/drafts?limit=50`)
      .set("Authorization", moderator).expect(200);
    const review = rows.find(({ event }: { event: { externalId: string; sourceName: string } }) =>
      event.externalId === data.externalId && event.sourceName === sourceName);
    expect(review.event.importSnapshot).toMatchObject({ event: candidate });
    expect(review.possibleDuplicates).toEqual(expect.arrayContaining([expect.objectContaining({ eventId: differentSource })]));
    const id = review.event.eventId;

    await request(app).post(`${admin}/import`).set("Authorization", moderator)
      .send({ ...data, sourceName }).expect(200).expect(({ body }) => expect(body.event.eventId).toBe(id));
    expect(await runStoredImport([source])).toMatchObject({ totals: { new: 0, unchanged: 1 } });

    await request(app).patch(`${admin}/${id}`).set("Authorization", moderator)
      .send({ title: "Título revisado", ...coords }).expect(200);
    await request(app).post(`${admin}/${id}/approve`).set("Authorization", moderator)
      .send({ sourceVerified: true }).expect(200);
    const published = await request(app).get(`${events}/${id}`).set("Authorization", regular).expect(200);
    expect(published.body).not.toHaveProperty("importSnapshot");

    observed = { ...candidate, status: "cancelled" };
    expect(await runStoredImport([source])).toMatchObject({ totals: { updated: 1 } });
    const reopened = await Event.unscoped().findByPk(id);
    expect(reopened).toMatchObject({ publicationStatus: "cancelled", title: "Título revisado", lastVerifiedAt: expect.any(Date) });
    expect(reopened?.importSnapshot).toMatchObject({ issues: ["cancelled"] });
  });

  it("exposes municipal sessions with missing UTC dates for moderation and blocks approval", async () => {
    const externalId = randomUUID();
    const event: SourceEvent = {
      title: "Actividades separadas",
      externalId,
      originalUrl: "https://example.org/actividades",
      venue: "Sala",
      start: "2026-12-08",
      end: "2026-12-10",
      schedule: "Martes y jueves",
      timing: "separate_sessions",
    };

    await runStoredImport([{ id: "santa-fe-capital-cultural", list: async () => ({ events: [event], warnings: [] }) }]);
    const { body: { rows } } = await request(app).get(`${admin}/drafts?limit=50`)
      .set("Authorization", moderator).expect(200);
    const review = rows.find(({ event }: { event: { externalId: string } }) => event.externalId === externalId);
    expect(review.event).toMatchObject({
      publicationStatus: "draft", startDate: null, endDate: null,
      importSnapshot: { issues: expect.arrayContaining(["multiday_schedule_requires_review"]), event: { schedule: "Martes y jueves" } },
    });
    await request(app).post(`${admin}/${review.event.eventId}/approve`).set("Authorization", moderator)
      .send({ sourceVerified: true }).expect(400);
    await expect(Event.update({
      publicationStatus: "published", lastVerifiedAt: new Date(), endDate: new Date(), ...coords,
    }, { where: { eventId: review.event.eventId } })).rejects.toThrow("events_verified_start_required");
  });

  it("repairs an incomplete record in place and publishes only after schedule and geocoding are verified", async () => {
    const start = new Date(Date.now() + hour).toISOString();
    const end = new Date(Date.now() + 2 * hour).toISOString();
    const sourceName = "test-municipal";
    const externalId = randomUUID();
    const candidate: SourceEvent = {
      title: "Concierto de reparación", externalId, originalUrl: "https://municipal.example.org/concierto",
      address: "San Martín 1234", venue: "Teatro municipal", start, end, category: "Música",
    };
    const source = { id: sourceName, list: async () => ({ events: [candidate], warnings: [] }) };
    const authorization = jest.replaceProperty(config, "eventImportAutoPublishSources", `${sourceName}=https://municipal.example.org`);
    const places = jest.spyOn(geocoding, "searchPlaces").mockResolvedValue({ status: "manual_required", results: [] });
    try {
      expect(await runStoredImport([source])).toMatchObject({ totals: { new: 1, drafts: 1, published: 0 } });
      const original = await Event.findOne({ where: { sourceName, externalId } });
      expect(original).toMatchObject({ publicationStatus: "draft", latitude: null, price: null });
      await EventInterest.create({ eventId: original!.eventId, userId: regularUserId });
      const dry = await runStoredImport([], { repair: true, dryRun: true });
      expect(dry).toMatchObject({ totals: { published: 0 } });
      expect((await Event.findByPk(original!.eventId))?.publicationStatus).toBe("draft");

      const matching = {
        placeId: "geoapify:verified-123", geocodingProvider: "geoapify",
        location: "San Martín 1234, Santa Fe", latitude: -31.63, longitude: -60.70,
        venueName: "Teatro municipal", city: "Santa Fe", province: "Santa Fe", countryCode: "AR",
        timezone: "America/Argentina/Buenos_Aires", precision: "exact" as const,
      };
      places.mockResolvedValue({ status: "ambiguous", results: [
        { ...matching, location: "San Martín 555, Santa Fe", venueName: "Otro establecimiento", placeId: "geoapify:wrong" },
        matching,
      ] });
      authorization.replaceValue(`${sourceName}=https://otro-dominio.example.org`);
      const unauthorized = await runStoredImport([source]);
      expect(unauthorized).toMatchObject({
        totals: { updated: 1, published: 0 },
        draftReasons: [{ reasons: expect.arrayContaining(["source_not_authorized"]) }],
      });
      authorization.replaceValue(`${sourceName}=https://municipal.example.org`);
      const repaired = await runStoredImport([], { repair: true });
      expect(repaired).toMatchObject({ totals: { published: 1 } });
      const official = await Event.findByPk(original!.eventId);
      expect(official).toMatchObject({
        eventId: original!.eventId, externalId, publicationStatus: "published", lastVerifiedAt: expect.any(Date),
        location: matching.location, venueName: matching.venueName, category: "music",
        city: "Santa Fe", province: "Santa Fe", countryCode: "AR", timezone: "America/Argentina/Cordoba",
        locationSource: "geocoded", placeId: matching.placeId, geocodingProvider: "geoapify", price: null,
      });
      expect(await EventInterest.count({ where: { eventId: original!.eventId } })).toBe(1);
      const second = await runStoredImport([source]);
      expect(second).toMatchObject({ totals: { unchanged: 1, new: 0, published: 0 } });
      const outage = await runStoredImport([{ id: sourceName,
        list: async () => { throw new Error("HTTP 503"); },
        revisit: async () => { throw new Error("HTTP 503"); },
      }]);
      expect(outage).toMatchObject({ totals: { sourceErrors: 2, cancelled: 0 } });
      expect((await Event.findByPk(original!.eventId))?.publicationStatus).toBe("published");
      await request(app).post(`${admin}/${original!.eventId}/cancel`).set("Authorization", moderator).expect(200);
      expect(await runStoredImport([source])).toMatchObject({ totals: { published: 0 } });
      expect((await Event.findByPk(original!.eventId))?.publicationStatus).toBe("cancelled");
    } finally {
      jest.restoreAllMocks();
    }
  });

  it("keeps covers private until authorized and returns an authorized cover in Events and Radar", async () => {
    const sourceName = "agenda-portadas";
    const origin = "https://municipal.example.org";
    const media = "https://media.example.org";
    const imageUrl = `${origin}/feria.webp`;
    const externalImage = `${media}/feria.webp`;
    const data = importData();
    let observed: SourceEvent = {
      externalId: data.externalId, originalUrl: `${origin}/feria`, title: "Muestra con portada",
      address: "San Martín 1234", start: data.startDate, end: data.endDate, imageUrl: externalImage, timing: "continuous",
    };
    const source = { id: sourceName, list: async () => ({ events: [observed], warnings: [] }) };
    jest.replaceProperty(config, "eventImportAutoPublishSources", `${sourceName}=${origin},${sourceName}=${media}`);
    const place = {
      placeId: "geoapify:cover-123", geocodingProvider: "geoapify",
      location: "San Martín 1234, Santa Fe", latitude: -31.63, longitude: -60.70,
      city: "Santa Fe", province: "Santa Fe", countryCode: "AR",
      timezone: "America/Argentina/Buenos_Aires", precision: "exact" as const,
    };
    jest.spyOn(geocoding, "searchPlaces").mockResolvedValue({ status: "confirmation_required", results: [place] });
    try {
      expect(await runStoredImport([source])).toMatchObject({ totals: { new: 1, published: 1 } });
      const saved = await Event.unscoped().findOne({ where: { sourceName, externalId: data.externalId } });
      expect(saved).toMatchObject({ imageUrl: null, importSnapshot: { event: { imageUrl: externalImage } } });
      const endpoint = `${events}/${saved!.eventId}`;
      const detail = () => request(app).get(endpoint).set("Authorization", regular).expect(200);
      expect((await detail()).body).toMatchObject({ imageUrl: null, imageAuthorized: false });
      expect((await detail()).body).not.toHaveProperty("importSnapshot");

      observed = { ...observed, imageUrl };
      expect(await runStoredImport([source])).toMatchObject({ totals: { new: 0, updated: 1 } });
      expect((await detail()).body).toMatchObject({ imageUrl, imageAuthorized: true });
      const nearby = await request(app).get("/api/radar/nearby?latitude=-31.63&longitude=-60.70&radius=1000")
        .set("Authorization", regular).expect(200);
      expect(nearby.body.data.events).toEqual(expect.arrayContaining([
        expect.objectContaining({ eventId: saved!.eventId, imageUrl, imageAuthorized: true }),
      ]));

      const replacement = "https://example.org/editorial.webp";
      await request(app).patch(`${admin}/${saved!.eventId}`).set("Authorization", moderator)
        .send({ imageUrl: replacement }).expect(200);
      await request(app).post(`${admin}/${saved!.eventId}/approve`).set("Authorization", moderator)
        .send({ sourceVerified: true, imageReuseAuthorized: true }).expect(200);
      observed = { ...observed, imageUrl: `${origin}/new.webp` };
      await runStoredImport([source]);
      expect((await detail()).body).toMatchObject({ imageUrl: replacement, imageAuthorized: true });

      observed = { ...observed, externalId: randomUUID(), originalUrl: `${origin}/cine`, title: "Cine con portada" };
      expect(await runStoredImport([source])).toMatchObject({ totals: { new: 1, published: 1 } });
      const createdWithImage = await Event.findOne({ where: { sourceName, externalId: observed.externalId } });
      expect(createdWithImage?.toJSON()).toMatchObject({ imageUrl: observed.imageUrl, imageAuthorized: true });
    } finally {
      jest.restoreAllMocks();
    }
  });

  it("uses each known session for Radar while listing the full event in Events", async () => {
    const now = Date.now();
    const date = (offset: number) => new Date(now + offset * hour).toISOString();
    const source = "agenda-radar-sessions";
    const id = await importDraft({ ...importData(), sourceName: source, startDate: date(-48), endDate: date(75) });
    await Event.update({ scheduleType: "specific", schedule: {
      timezone: "America/Argentina/Cordoba", startDay: null, endDay: null, sourceText: null,
      sessions: [{ startsAt: date(-48), endsAt: date(-46) }, { startsAt: date(72), endsAt: date(75) }],
    } }, { where: { eventId: id } });
    await request(app).post(`${admin}/${id}/approve`).set("Authorization", moderator).send({ sourceVerified: true }).expect(200);
    const listing = await request(app).get(`${events}?all=true`).set("Authorization", regular).expect(200);
    expect(JSON.stringify(listing.body)).toContain(id);
    const distant = await request(app).get(radar).set("Authorization", regular).expect(200);
    expect(JSON.stringify(distant.body)).not.toContain(id);
    const edit = await request(app).patch(`${admin}/${id}`).set("Authorization", moderator)
      .send({ startDate: date(23), endDate: date(25) }).expect(200);
    expect(edit.body.event).toMatchObject({ scheduleType: "unknown", schedule: null });
    await request(app).post(`${admin}/${id}/approve`).set("Authorization", moderator)
      .send({ sourceVerified: true }).expect(400);

    const sessions = [{ startsAt: date(23), endsAt: date(25) }];
    await request(app).patch(`${admin}/${id}`).set("Authorization", moderator)
      .send({ startDate: date(24), sessions }).expect(400);
    const replacement = await request(app).patch(`${admin}/${id}`).set("Authorization", moderator)
      .send({ sessions }).expect(200);
    expect(replacement.body.event).toMatchObject({
      scheduleType: "specific", startDate: date(23), endDate: date(25), schedule: { sessions },
    });
    await request(app).post(`${admin}/${id}/approve`).set("Authorization", moderator)
      .send({ sourceVerified: true }).expect(200);
    const nearby = await request(app).get(radar).set("Authorization", regular).expect(200);
    expect(JSON.stringify(nearby.body)).toContain(id);
  });

  it("clears obsolete importer-owned free prices and preserves prices set by moderation", async () => {
    const dates = importData();
    const sourceName = "agenda-verificacion-precios";
    const baseline: SourceEvent = {
      externalId: dates.externalId, originalUrl: "https://example.org/eventos/precio",
      title: "Evento con cambio de precio", venue: "Sala de eventos", start: dates.startDate, end: dates.endDate,
    };
    let observation = { ...baseline, price: "Gratuito" };
    const source = { id: sourceName, list: async () => ({ events: [observation], warnings: [] }) };
    await runStoredImport([source]);
    const official = await Event.findOne({ where: { sourceName, externalId: dates.externalId } });
    expect(official?.price).toBe(0);
    const id = official!.eventId;
    await request(app).patch(`${admin}/${id}`).set("Authorization", moderator).send(coords).expect(200);
    await request(app).post(`${admin}/${id}/approve`).set("Authorization", moderator)
      .send({ sourceVerified: true }).expect(200);

    observation = { ...baseline, price: "" };
    await runStoredImport([source]);
    expect((await Event.findByPk(id))?.price).toBe(0);

    observation = { ...baseline, price: "Entrada arancelada" };
    await runStoredImport([source]);
    expect(await Event.findByPk(id)).toMatchObject({ price: null, publicationStatus: "published" });

    observation = { ...baseline, price: "Gratuito" };
    await runStoredImport([source]);
    expect((await Event.findByPk(id))?.price).toBe(0);
    observation = { ...baseline, price: "Gratuito", notes: ["conflicting_price"] };
    await runStoredImport([source]);
    expect((await Event.findByPk(id))?.price).toBeNull();

    await request(app).patch(`${admin}/${id}`).set("Authorization", moderator).send({ price: 0 }).expect(200);
    observation = { ...baseline, price: "$5000" };
    await runStoredImport([source]);
    expect((await Event.findByPk(id))?.price).toBe(0);
  });

});

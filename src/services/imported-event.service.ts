import { invalidateEvents } from "../config/realtime";
import { Op, Transaction, UniqueConstraintError } from "sequelize";
import { RADAR_EVENT_OWNER_ID } from "../constants/account.constants";
import { sequelize, User } from "../models";
import Event from "../models/event.model";
import type {
  ApproveImportedEventInput,
  EditImportedEventInput,
  ImportEventInput,
} from "../schemas/imported-event.schema";
import { serverUnavailable } from "@hapi/boom";
import { badRequest, conflict, notFound } from "../utils/errors";
import type { EventAttributes } from "../interfaces/event.interface";
import { normalizeEventText } from "../utils/normalize-event-text";

const importedEvents = { sourceType: { [Op.ne]: "user" as const } };
const duplicateWindowMs = 60 * 60 * 1000;

export async function possibleDuplicates(event: Event, transaction?: Transaction, includeSameSource = false) {
  const title = normalizeEventText(event.title);
  const location = normalizeEventText(event.location);
  if (!title || !location || !event.startDate) return [];

  const start = event.startDate.getTime();
  const candidates = await Event.findAll({
    attributes: ["eventId", "title", "startDate", "location", "venueName", "sourceName", "sourceUrl", "publicationStatus"],
    where: {
      ...importedEvents,
      publicationStatus: { [Op.in]: ["draft", "published"] },
      startDate: { [Op.between]: [new Date(start - duplicateWindowMs), new Date(start + duplicateWindowMs)] },
      eventId: { [Op.ne]: event.eventId },
      ...(!includeSameSource && { [Op.and]: sequelize.where(
        sequelize.fn("lower", sequelize.fn("btrim", sequelize.col("source_name"))),
        Op.ne,
        sequelize.fn("lower", sequelize.fn("btrim", event.sourceName)),
      ) }),
    },
    order: [["startDate", "ASC"], ["eventId", "ASC"]],
    transaction,
  });
  return candidates.filter((candidate) =>
    normalizeEventText(candidate.title) === title && (
      normalizeEventText(candidate.location) === location || Boolean(includeSameSource &&
        normalizeEventText(event.venueName) && normalizeEventText(candidate.venueName) === normalizeEventText(event.venueName))
    ),
  );
}

async function reviewData(event: Event, transaction?: Transaction) {
  return { event, possibleDuplicates: await possibleDuplicates(event, transaction) };
}

function withLockedImport<T>(eventId: string, update: (_event: Event, _transaction: Transaction) => Promise<T>) {
  return sequelize.transaction(async (transaction) => {
    const event = await Event.unscoped().findOne({
      where: { eventId, ...importedEvents },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!event) throw notFound("Imported event not found");
    transaction.afterCommit(invalidateEvents);
    return update(event, transaction);
  });
}

export function publicationIssues(event: Event) {
  const issues: string[] = [];
  if (!event.title.trim()) issues.push("missing_title");
  if (!event.location?.trim()) issues.push("missing_venue");
  if (!event.startDate || !event.endDate || !Number.isFinite(event.startDate.getTime()) ||
      !Number.isFinite(event.endDate.getTime()) || event.endDate <= event.startDate) {
    issues.push("invalid_publication_dates");
  }
  if (event.latitude == null || event.longitude == null ||
      !Number.isFinite(Number(event.latitude)) || Math.abs(Number(event.latitude)) > 90 ||
      !Number.isFinite(Number(event.longitude)) || Math.abs(Number(event.longitude)) > 180) {
    issues.push("invalid_publication_coordinates");
  }
  if (!event.sourceName?.trim() || !event.sourceUrl) issues.push("missing_source");
  return issues;
}

export function publishImportedEvent(event: Event, transaction: Transaction) {
  return event.update({ publicationStatus: "published", lastVerifiedAt: new Date() }, { transaction });
}

type ImportedDraftInput = Omit<ImportEventInput, "startDate"> & { startDate: Date | null };

export async function ensureImportedDraft(data: ImportedDraftInput, transaction?: Transaction) {
  const identity = {
    eventType:"event" as const,
    externalId: data.externalId,
    [Op.and]: sequelize.where(
      sequelize.fn("lower", sequelize.fn("btrim", sequelize.col("source_name"))),
      sequelize.fn("lower", sequelize.fn("btrim", data.sourceName)),
    ),
  };

  const existing = await Event.findOne({ where: identity, transaction });
  if (existing) return { created: false, event: existing };

  const owner = await User.findOne({
    where: { userId: RADAR_EVENT_OWNER_ID, accountType: "institutional" },
    attributes: ["userId"],
    transaction,
  });
  if (!owner) throw serverUnavailable("Run the Radar institutional account seeder before importing");

  const create = (writeTransaction?: Transaction) => Event.create({
    ...data,
    eventType:"event",
    endDate: data.endDate ?? null,
    userId: owner.userId,
    isPublic: true,
    publicationStatus: "draft",
  }, { transaction: writeTransaction });

  try {
    const event = transaction ? await sequelize.transaction({ transaction }, create) : await create();
    return { created: true, event };
  } catch (error) {
    if (!(error instanceof UniqueConstraintError)) throw error;
    const winner = await Event.findOne({ where: identity, transaction });
    if (!winner) throw error;
    return { created: false, event: winner };
  }
}

export async function importEvent(data: ImportEventInput) {
  const { created, event } = await ensureImportedDraft(data);
  return { created, ...await reviewData(event) };
}

export async function listEventDrafts(page: number, limit: number) {
  const { count, rows } = await Event.unscoped().findAndCountAll({
    where: { ...importedEvents, publicationStatus: "draft" },
    order: [["createdAt", "DESC"], ["eventId", "ASC"]],
    limit,
    offset: (page - 1) * limit,
  });
  return { count, rows: await Promise.all(rows.map((event) => reviewData(event))) };
}

export function returnImportToReview(
  event: Event,
  data: Partial<EventAttributes>,
  transaction: Transaction,
) {
  return event.update({ ...data, publicationStatus: "draft", lastVerifiedAt: null }, { transaction });
}

function scheduleEdits(event: Event, { startDate, endDate, scheduleType, sessions }: EditImportedEventInput): Partial<EventAttributes> {
  if (sessions) {
    const ordered = [...sessions].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
    const first = ordered[0].startsAt;
    const last = ordered.reduce((end, entry) => entry.endsAt > end ? entry.endsAt : end, ordered[0].endsAt);
    if ((startDate && startDate > first) || (endDate && endDate < last)) {
      throw badRequest("Event dates must contain every session");
    }
    return {
      startDate: startDate ?? first,
      endDate: endDate ?? last,
      scheduleType: "specific",
      schedule: {
        timezone: event.schedule?.timezone ?? event.timezone ?? "UTC",
        startDay: null, endDay: null, sourceText: null,
        sessions: ordered.map(({ startsAt, endsAt }) => ({ startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString() })),
      },
    };
  }
  if (scheduleType === "continuous") return { scheduleType, schedule: null };

  const datesChanged = (startDate && startDate.getTime() !== event.startDate?.getTime()) ||
    (endDate && endDate.getTime() !== event.endDate?.getTime());
  if (datesChanged && (event.scheduleType === "daily" || event.scheduleType === "specific")) {
    return { scheduleType: "unknown", schedule: null };
  }
  return {};
}

export function editImportedEvent(eventId: string, data: EditImportedEventInput) {
  return withLockedImport(eventId, async (event, transaction) => {
    if (event.publicationStatus !== "draft" && event.publicationStatus !== "published") {
      throw conflict("Only draft and published imports can be edited");
    }
    const { sessions, scheduleType, ...fields } = data;
    const schedule = scheduleEdits(event, { startDate: fields.startDate, endDate: fields.endDate, scheduleType, sessions });
    const manualFields = new Set([...(event.importManualFields ?? []), ...Object.keys(fields), ...Object.keys(schedule)]);
    if (schedule.scheduleType) {
      ["startDate", "endDate"].forEach((field) => manualFields.add(field));
    }
    const locationFields = ["location", "latitude", "longitude"];
    const positionChanged = locationFields.some((field) => field in data);
    if (positionChanged) locationFields.forEach((field) => manualFields.add(field));
    const position = positionChanged && event.locationSource ? {
      locationSource: null, placeId: null, geocodingProvider: null,
      city: null, province: null, countryCode: null, timezone: null,
    } : {};
    await returnImportToReview(event, { ...fields, ...schedule, ...position }, transaction);
    await event.update({ importManualFields: [...manualFields] }, { transaction, silent: true });
    return reviewData(event, transaction);
  });
}

export function approveImportedEvent(eventId: string, approval: ApproveImportedEventInput) {
  return withLockedImport(eventId, async (event, transaction) => {
    if (event.publicationStatus === "published") return event;
    if (event.publicationStatus !== "draft") throw conflict("Only drafts can be approved");

    if (event.scheduleType === "unknown" && event.importManualFields?.includes("schedule")) {
      throw badRequest("Confirm replacement sessions or a continuous schedule before approving");
    }
    const issues = publicationIssues(event);
    if (issues.some((item) => ["missing_title", "missing_venue", "invalid_publication_dates"].includes(item))) {
      throw badRequest("Publication requires a title, a venue and an end date after the start date");
    }
    if (issues.includes("invalid_publication_coordinates")) throw badRequest("Publication requires valid latitude and longitude");
    if (issues.includes("missing_source") || !approval.sourceVerified) throw badRequest("Publication requires a verified source");
    if (event.imageUrl && !approval.imageReuseAuthorized) {
      throw badRequest("Confirm image reuse permission or remove the image before approving");
    }
    const candidates = await possibleDuplicates(event, transaction);
    const reviewed = new Set(approval.reviewedDuplicateIds);
    if (candidates.some((candidate) => !reviewed.has(candidate.eventId))) {
      throw conflict("Review all possible duplicates before approving");
    }

    return publishImportedEvent(event, transaction);
  });
}

export function closeImportedEvent(eventId: string, status: "cancelled" | "rejected") {
  return withLockedImport(eventId, async (event, transaction) => {
    if (event.publicationStatus === status) return event;
    const canClose = event.publicationStatus === "draft" ||
      (status === "cancelled" && event.publicationStatus === "published");
    if (!canClose) throw conflict(`Cannot move a ${event.publicationStatus} event to ${status}`);

    return event.update({ publicationStatus: status }, { transaction });
  });
}

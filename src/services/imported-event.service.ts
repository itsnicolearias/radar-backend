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
import { normalizeEventText } from "../utils/normalize-event-text";

const importedEvents = { sourceType: { [Op.ne]: "user" as const } };
const duplicateWindowMs = 60 * 60 * 1000;

async function possibleDuplicates(event: Event, transaction?: Transaction) {
  const title = normalizeEventText(event.title);
  const location = normalizeEventText(event.location);
  if (!title || !location || !event.startDate) return [];

  const start = event.startDate.getTime();
  const candidates = await Event.findAll({
    attributes: ["eventId", "title", "startDate", "location", "sourceName", "sourceUrl", "publicationStatus"],
    where: {
      ...importedEvents,
      publicationStatus: { [Op.in]: ["draft", "published"] },
      startDate: { [Op.between]: [new Date(start - duplicateWindowMs), new Date(start + duplicateWindowMs)] },
      [Op.and]: sequelize.where(
        sequelize.fn("lower", sequelize.fn("btrim", sequelize.col("source_name"))),
        Op.ne,
        sequelize.fn("lower", sequelize.fn("btrim", event.sourceName)),
      ),
    },
    order: [["startDate", "ASC"], ["eventId", "ASC"]],
    transaction,
  });
  return candidates.filter((candidate) =>
    normalizeEventText(candidate.title) === title && normalizeEventText(candidate.location) === location,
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
    return update(event, transaction);
  });
}

function validatePublication(event: Event, approval: ApproveImportedEventInput) {
  if (!event.title.trim() || !event.location?.trim() || !event.startDate || !event.endDate ||
      !Number.isFinite(event.startDate.getTime()) || !Number.isFinite(event.endDate.getTime()) ||
      event.endDate <= event.startDate) {
    throw badRequest("Publication requires a title, a venue and an end date after the start date");
  }

  if (event.latitude == null || event.longitude == null ||
      !Number.isFinite(Number(event.latitude)) || Math.abs(Number(event.latitude)) > 90 ||
      !Number.isFinite(Number(event.longitude)) || Math.abs(Number(event.longitude)) > 180) {
    throw badRequest("Publication requires valid latitude and longitude");
  }
  if (!event.sourceName?.trim() || !event.sourceUrl || !approval.sourceVerified) {
    throw badRequest("Publication requires a verified source");
  }
  if (event.imageUrl && !approval.imageReuseAuthorized) {
    throw badRequest("Confirm image reuse permission or remove the image before approving");
  }
}

type ImportedDraftInput = Omit<ImportEventInput, "startDate"> & { startDate: Date | null };

export async function ensureImportedDraft(data: ImportedDraftInput, transaction?: Transaction) {
  const identity = {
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
  data: EditImportedEventInput,
  transaction: Transaction,
) {
  return event.update({ ...data, publicationStatus: "draft", lastVerifiedAt: null }, { transaction });
}

export function editImportedEvent(eventId: string, data: EditImportedEventInput) {
  return withLockedImport(eventId, async (event, transaction) => {
    if (event.publicationStatus !== "draft" && event.publicationStatus !== "published") {
      throw conflict("Only draft and published imports can be edited");
    }
    await returnImportToReview(event, data, transaction);
    return reviewData(event, transaction);
  });
}

export function approveImportedEvent(eventId: string, approval: ApproveImportedEventInput) {
  return withLockedImport(eventId, async (event, transaction) => {
    if (event.publicationStatus === "published") return event;
    if (event.publicationStatus !== "draft") throw conflict("Only drafts can be approved");

    validatePublication(event, approval);
    const candidates = await possibleDuplicates(event, transaction);
    const reviewed = new Set(approval.reviewedDuplicateIds);
    if (candidates.some((candidate) => !reviewed.has(candidate.eventId))) {
      throw conflict("Review all possible duplicates before approving");
    }

    return event.update({
      publicationStatus: "published",
      lastVerifiedAt: new Date(),
    }, { transaction });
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

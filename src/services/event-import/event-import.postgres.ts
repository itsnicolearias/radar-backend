import { createHash } from "node:crypto"
import { setTimeout as delay } from "node:timers/promises"
import { isDeepStrictEqual } from "node:util"
import { QueryTypes, Transaction } from "sequelize"
import { config } from "../../config/config"
import sequelize from "../../config/sequelize"
import type { EventSourceAdapter } from "../../interfaces/event-source-adapter.interface"
import Event from "../../models/event.model"
import { normalizeEventText } from "../../utils/normalize-event-text"
import { searchPlaces } from "../geocoding/geocoding.service"
import { ensureImportedDraft, returnImportToReview } from "../imported-event.service"
import { Draft, importEvents, ImportStore, sameOccurrence } from "./event-import.service"

function storedId(id: string) {
  return id.length <= 255 ? id : `sha256:${createHash("sha256").update(id).digest("hex")}`
}

class PostgresImportStore implements ImportStore {
  private readonly transaction: Transaction

  constructor(transaction: Transaction) {
    this.transaction = transaction
  }

  private async select<T extends object>(sql: string, bind: Record<string, unknown>) {
    return sequelize.query<T>(sql, { bind, type: QueryTypes.SELECT, transaction: this.transaction, logging: false })
  }

  async find(source: string, id: string) {
    const [row] = await this.select<{ snapshot: Draft }>(
      "SELECT import_snapshot AS snapshot FROM events WHERE lower(btrim(source_name)) = $source AND external_id = $id",
      { source, id: storedId(id) },
    )
    return row?.snapshot ?? undefined
  }

  async recent(source: string, since: Date, exclude: string[]) {
    const rows = await this.select<{ snapshot: Draft }>(`
      SELECT import_snapshot AS snapshot FROM events
      WHERE lower(btrim(source_name)) = $source AND import_snapshot IS NOT NULL
        AND NOT (external_id = ANY(CAST($exclude AS text[])))
        AND (coalesce(end_date, start_date, created_at) >= $since
          OR left(coalesce(import_snapshot->'event'->>'end', import_snapshot->'event'->>'start'), 10) >= $sinceDay)
      ORDER BY import_checked_at, external_id
      LIMIT 25
    `, { source, since, sinceDay: since.toISOString().slice(0, 10), exclude: exclude.map(storedId) })
    return rows.map((row) => row.snapshot)
  }

  async isDuplicate(draft: Draft) {
    const bind = { start: draft.startsAt, url: draft.event.originalUrl, endDay: draft.event.end?.slice(0, 10) ?? null }
    const drafts = await this.select<{ snapshot: Draft }>(
      `SELECT import_snapshot AS snapshot FROM events
        WHERE import_snapshot IS NOT NULL AND (
          import_snapshot->>'startsAt' = $start OR import_snapshot->'event'->>'originalUrl' = $url
          OR left(import_snapshot->'event'->>'end', 10) = $endDay
        )`, bind,
    )
    return drafts.some(({ snapshot }) => sameOccurrence(draft, snapshot))
  }

  async checked(source: string, id: string) {
    await sequelize.query(`
      UPDATE events SET import_checked_at = now()
      WHERE lower(btrim(source_name)) = $source AND external_id = $id
    `, { bind: { source, id: storedId(id) }, transaction: this.transaction, logging: false })
  }

  async save(draft: Draft) {
    const { event, geocoding, startsAt, endsAt } = draft
    const { event: imported, created } = await ensureImportedDraft({
      sourceType: "official",
      sourceName: draft.source,
      externalId: storedId(event.externalId),
      sourceUrl: event.originalUrl,
      title: event.title!.slice(0, 100),
      description: event.description,
      location: (event.address ?? event.venue)?.slice(0, 150),
      category: event.category?.slice(0, 255),
      organizerName: event.organizer?.slice(0, 150),
      startDate: startsAt ? new Date(startsAt) : null,
      endDate: endsAt ? new Date(endsAt) : undefined,
      latitude: geocoding?.latitude,
      longitude: geocoding?.longitude,
      price: normalizeEventText(event.price) === "gratuito" && !draft.issues.includes("conflicting_price") ? 0 : undefined,
    }, this.transaction)

    const locked = await Event.unscoped().findByPk(imported.eventId, {
      transaction: this.transaction, lock: this.transaction.LOCK.UPDATE,
    })
    if (!locked) throw new Error("Imported event disappeared before its observation was saved")
    const previous = locked.importSnapshot as Draft | null
    // Keep moderator edits. A changed or withdrawn source reopens the event for review.
    if (locked.publicationStatus === "published" && previous &&
        (!isDeepStrictEqual(previous.event, event) || previous.unavailable !== draft.unavailable)) {
      await returnImportToReview(locked, {}, this.transaction)
    }
    await locked.update({
      importSnapshot: draft, importCheckedAt: new Date(),
    }, { transaction: this.transaction, silent: true })
    return created ? "created" as const : "updated" as const
  }
}

export async function runStoredImport(adapters: EventSourceAdapter[]) {
  return sequelize.transaction(async (transaction) => {
    const [lock] = await sequelize.query<{ acquired: boolean }>(
      "SELECT pg_try_advisory_xact_lock(805, 1) AS acquired",
      { transaction, type: QueryTypes.SELECT, logging: false },
    )
    if (!lock.acquired) return { skipped: "already_running" as const }
    const geoapifyInterval = Math.ceil(1000 / config.geocodingRequestsPerSecond)
    const georefInterval = config.georefEnabled ? Math.ceil(60_000 / config.georefRequestsPerMinute) : 0
    let nextLookup = 0
    return importEvents(adapters, new PostgresImportStore(transaction), async (address) => {
      const remaining = nextLookup - Date.now()
      if (remaining > 0) await delay(remaining)
      nextLookup = Date.now() + Math.max(geoapifyInterval, georefInterval)
      const { results } = await searchPlaces({ address, city: "Santa Fe", province: "Santa Fe", countryCode: "AR" })
      const candidates = results.filter((place) => place.countryCode === "AR" &&
        ["santa fe", "santa fe de la vera cruz"].includes(normalizeEventText(place.city)) &&
        normalizeEventText(place.province) === "santa fe")
      return candidates.length === 1 ? candidates[0] : null
    })
  })
}

export async function closeImportDatabase() {
  await sequelize.close()
}

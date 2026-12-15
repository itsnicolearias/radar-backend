import { createHash } from "node:crypto"
import { QueryTypes, Transaction } from "sequelize"
import sequelize from "../../config/sequelize"
import type { EventSourceAdapter } from "../../interfaces/event-source-adapter.interface"
import type { GeocodedPlace } from "../../interfaces/geocoding.interface"
import Event from "../../models/event.model"
import { ensureImportedDraft, possibleDuplicates, publishImportedEvent, returnImportToReview } from "../imported-event.service"
import { Draft, importEvents, ImportStore, sameOccurrence } from "./event-import.service"
import { mergeFields, observedFields, sourceMoved } from "./import-fields"
import { importPolicy } from "./import-policy"
import { municipalGeocoder } from "./municipal-geocoding"
import { pickMunicipalPlace } from "./municipal-place"

function storedId(id: string) {
  return id.length <= 255 ? id : `sha256:${createHash("sha256").update(id).digest("hex")}`
}

class PostgresImportStore implements ImportStore {
  private readonly transaction: Transaction
  private readonly policy = importPolicy()

  constructor(transaction: Transaction) {
    this.transaction = transaction
  }

  private async select<T extends object>(sql: string, bind: Record<string, unknown>) {
    return sequelize.query<T>(sql, { bind, type: QueryTypes.SELECT, transaction: this.transaction, logging: false })
  }

  private async existing(source: string, id: string) {
    const [row] = await this.select<{ eventId: string; snapshot: Draft | null }>(
      `SELECT event_id AS "eventId", import_snapshot AS snapshot FROM events
      WHERE event_type='event' AND lower(btrim(source_name)) = $source AND external_id = $id`, { source, id: storedId(id) },
    )
    return row
  }

  async find(source: string, id: string) {
    return (await this.existing(source, id))?.snapshot ?? undefined
  }

  async recent(source: string, since: Date, exclude: string[]) {
    const rows = await this.select<{ snapshot: Draft }>(`
      SELECT import_snapshot AS snapshot FROM events
      WHERE event_type='event' AND lower(btrim(source_name)) = $source AND import_snapshot IS NOT NULL
        AND NOT (external_id = ANY(CAST($exclude AS text[])))
        AND (coalesce(end_date, start_date, created_at) >= $since
          OR left(coalesce(import_snapshot->'event'->>'end', import_snapshot->'event'->>'start'), 10) >= $sinceDay)
      ORDER BY import_checked_at, external_id
      LIMIT 25
    `, { source, since, sinceDay: since.toISOString().slice(0, 10), exclude: exclude.map(storedId) })
    return rows.map((row) => row.snapshot)
  }

  async repairSources(): Promise<EventSourceAdapter[]> {
    const rows = await this.select<{ snapshot: Draft }>(`
      SELECT import_snapshot AS snapshot FROM events
      WHERE import_snapshot IS NOT NULL AND source_type = 'official'
      ORDER BY source_name, external_id
    `, {})
    const sources = new Map<string, Draft["event"][]>()
    for (const { snapshot } of rows) {
      const events = sources.get(snapshot.source) ?? []
      events.push(snapshot.event)
      sources.set(snapshot.source, events)
    }
    return [...sources].map(([id, events]) => ({ id, list: async () => ({ events, warnings: [] }) }))
  }

  async isDuplicate(draft: Draft) {
    const bind = { start: draft.startsAt ? new Date(draft.startsAt) : null, url: draft.event.originalUrl, endDay: draft.event.end?.slice(0, 10) ?? null }
    const drafts = await this.select<{ snapshot: Draft }>(
      `SELECT import_snapshot AS snapshot FROM events
        WHERE import_snapshot IS NOT NULL
          AND NOT (lower(btrim(source_name)) = $source AND external_id = $id)
          AND (source_url = $url OR start_date = $start
            OR left(import_snapshot->'event'->>'end', 10) = $endDay)`, { ...bind, source: draft.source, id: storedId(draft.event.externalId) },
    )
    return drafts.some(({ snapshot }) => sameOccurrence(draft, snapshot))
  }

  async checked(source: string, id: string) {
    await sequelize.query(`
      UPDATE events SET import_checked_at = now()
      WHERE event_type='event' AND lower(btrim(source_name)) = $source AND external_id = $id
    `, { bind: { source, id: storedId(id) }, transaction: this.transaction, logging: false })
  }

  async hasVerifiedLocation(draft: Draft) {
    const existing = await this.existing(draft.source, draft.event.externalId)
    if (!existing) return false
    const event = await Event.unscoped().findByPk(existing.eventId, { transaction: this.transaction })
    if (!event) return false
    if (event.publicationStatus === "rejected" || event.publicationStatus === "cancelled") return true
    if (sourceMoved(draft, existing.snapshot ?? undefined)) return false
    return event.latitude != null && event.longitude != null &&
      Boolean(event.locationSource || event.importManualFields?.includes("latitude"))
  }

  async reuseGeocoding(event: Draft["event"]) {
    if (!event.address && !event.venue) return undefined
    const [row] = await this.select<{ snapshot: Draft }>(`
      SELECT import_snapshot AS snapshot FROM events
      WHERE source_type = 'official' AND publication_status = 'published' AND location_source = 'geocoded'
        AND import_snapshot->'geocoding'->>'placeId' = place_id
        AND (CASE WHEN $address::text IS NOT NULL THEN import_snapshot->'event'->>'address' = $address
          ELSE import_snapshot->'event'->>'venue' = $venue END)
      ORDER BY last_verified_at DESC LIMIT 1
    `, { address: event.address ?? null, venue: event.venue ?? null })
    return row?.snapshot.geocoding ?? undefined
  }

  async save(draft: Draft) {
    const { event } = draft
    const category = this.policy.category(event.category)
    const fields = observedFields(draft, category)
    const { event: imported, created } = await ensureImportedDraft({
      sourceType: "official", sourceName: draft.source, externalId: storedId(event.externalId),
      sourceUrl: event.originalUrl, title: fields.title!, startDate: fields.startDate ?? null,
    }, this.transaction)
    const locked = await Event.unscoped().findByPk(imported.eventId, {
      transaction: this.transaction, lock: this.transaction.LOCK.UPDATE,
    })
    if (!locked) throw new Error("Imported event disappeared before its observation was saved")
    const previous = locked.importSnapshot as Draft | null
    const closed = locked.publicationStatus === "rejected" || locked.publicationStatus === "cancelled"
    const { patch, managed } = mergeFields(locked, draft, category, previous ?? undefined, created, this.policy.authorizedImage(draft))
    let changed = !closed && Object.keys(patch).length > 0
    if (changed) await locked.update(patch, { transaction: this.transaction })

    let published = false
    let cancelled = false
    const reasons = this.policy.reasons(locked, draft)
    const movedWithoutCoordinates = sourceMoved(draft, previous ?? undefined) && !patch.locationSource &&
      (!draft.geocoding || locked.placeId !== draft.geocoding.placeId)
    if (movedWithoutCoordinates) reasons.push("source_location_changed")
    const verifiedLocation = locked.latitude != null && locked.longitude != null
      ? (patch.locationSource || !previous
        ? { address: event.address, venue: event.venue }
        : previous.verifiedLocation ?? { address: previous.event.address, venue: previous.event.venue })
      : undefined
    if (!closed && event.status === "cancelled" && !draft.unavailable) {
      await locked.update({ publicationStatus: "cancelled", lastVerifiedAt: new Date() }, { transaction: this.transaction })
      cancelled = changed = true
    } else if (locked.publicationStatus === "published" && !draft.unavailable &&
        (event.status === "postponed" || movedWithoutCoordinates || (draft.scheduleType === "unknown" && previous &&
          ((event.start && previous.event.start && event.start !== previous.event.start) ||
           (event.end && previous.event.end && event.end !== previous.event.end))))) {
      await returnImportToReview(locked, {}, this.transaction)
      changed = true
    } else if (locked.publicationStatus === "draft" && reasons.length === 0) {
      if ((await possibleDuplicates(locked, this.transaction, true)).length) reasons.push("possible_duplicate")
      else {
        await publishImportedEvent(locked, this.transaction)
        published = changed = true
      }
    }
    if (locked.publicationStatus === "published" && changed && !published && reasons.length === 0) {
      await locked.update({ lastVerifiedAt: new Date() }, { transaction: this.transaction })
    }
    await locked.update({
      importSnapshot: { ...draft, verifiedLocation, managed: closed ? previous?.managed : managed, publicationReasons: reasons },
      importCheckedAt: new Date(),
    }, { transaction: this.transaction, silent: true })
    return { created, changed, published, cancelled, draft: locked.publicationStatus === "draft", eventId: locked.eventId, reasons }
  }
}

class DryRunRollback extends Error {
  readonly result: Awaited<ReturnType<typeof importEvents>>

  constructor(result: Awaited<ReturnType<typeof importEvents>>) {
    super("Discarding repair dry-run changes")
    this.result = result
  }
}

export async function runStoredImport(adapters: EventSourceAdapter[], options: { repair?: boolean; dryRun?: boolean } = {}) {
  try {
    return await sequelize.transaction(async (transaction) => {
      const [lock] = await sequelize.query<{ acquired: boolean }>(
        "SELECT pg_try_advisory_xact_lock(805, 1) AS acquired",
        { transaction, type: QueryTypes.SELECT, logging: false },
      )
      if (!lock.acquired) return { skipped: "already_running" as const }
      const store = new PostgresImportStore(transaction)
      const geocode = municipalGeocoder()
      const lookup = async (event: Draft["event"]) => {
        const reused: GeocodedPlace | undefined = await store.reuseGeocoding(event)
        if (reused) {
          const match = pickMunicipalPlace(event, [reused])
          if (match.status === "success") return match
        }
        return options.dryRun ? { status: "skipped" as const } : geocode(event)
      }
      const result = await importEvents(options.repair ? await store.repairSources() : adapters, store, lookup, options.repair)
      if (options.dryRun) throw new DryRunRollback(result)
      if (!options.repair) for (const source of result.sources) {
        const partial = source.sourceErrors || source.rejected || source.geocodingErrors
        const [last] = await sequelize.query<{succeeded_at:Date}>(partial
          ? "SELECT succeeded_at FROM event_import_success WHERE source=$1"
          : `INSERT INTO event_import_success(source,succeeded_at) VALUES($1,clock_timestamp())
             ON CONFLICT(source) DO UPDATE SET succeeded_at=excluded.succeeded_at RETURNING succeeded_at`,
          {bind:[source.source],type:QueryTypes.SELECT,transaction})
        source.lastSuccessAt=last?.succeeded_at??null
      }
      return result
    })
  } catch (error) {
    if (error instanceof DryRunRollback) return error.result
    throw error
  }
}

export async function closeImportDatabase() {
  await sequelize.close()
}

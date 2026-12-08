import { setTimeout as delay } from "node:timers/promises"
import { QueryTypes, Transaction } from "sequelize"
import { config } from "../../config/config"
import sequelize from "../../config/sequelize"
import type { EventSourceAdapter } from "../../interfaces/event-source-adapter.interface"
import { searchPlaces } from "../geocoding/geocoding.service"
import { Draft, identityText, importEvents, ImportStore, sameOccurrence } from "./event-import.service"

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
      "SELECT snapshot FROM event_import_drafts WHERE source = $source AND external_id = $id",
      { source, id },
    )
    return row?.snapshot
  }

  async recent(source: string, since: Date, exclude: string[]) {
    const rows = await this.select<{ snapshot: Draft }>(`
      SELECT snapshot FROM event_import_drafts
      WHERE source = $source AND NOT (external_id = ANY(CAST($exclude AS text[])))
        AND (coalesce(ends_at, starts_at, created_at) >= $since
          OR left(coalesce(snapshot->'event'->>'end', snapshot->'event'->>'start'), 10) >= $sinceDay)
      ORDER BY last_checked_at, external_id
      LIMIT 25
    `, { source, since, sinceDay: since.toISOString().slice(0, 10), exclude })
    return rows.map((row) => row.snapshot)
  }

  // Replace the semantic comparison here when BE-04 is available on dev.
  async isDuplicate(draft: Draft) {
    const bind = { start: draft.startsAt, url: draft.event.originalUrl, endDay: draft.event.end?.slice(0, 10) ?? null }
    const drafts = await this.select<{ snapshot: Draft }>(
      `SELECT snapshot FROM event_import_drafts
        WHERE starts_at = $start OR snapshot->'event'->>'originalUrl' = $url
          OR left(snapshot->'event'->>'end', 10) = $endDay`, bind,
    )
    if (drafts.some(({ snapshot }) => sameOccurrence(draft, snapshot))) return true
    if (!draft.startsAt) return false
    const events = await this.select<{ title: string; location: string | null; venue_name: string | null }>(
      "SELECT title, location, venue_name FROM events WHERE start_date = $start", { start: draft.startsAt },
    )
    return events.some((event) => identityText(event.title) === identityText(draft.event.title) &&
      [identityText(draft.event.address), identityText(draft.event.venue)].some(
        (value) => value && [identityText(event.location), identityText(event.venue_name)].includes(value),
      ))
  }

  async checked(source: string, id: string) {
    await sequelize.query(`
      UPDATE event_import_drafts SET last_checked_at = now() WHERE source = $source AND external_id = $id
    `, { bind: { source, id }, transaction: this.transaction, logging: false })
  }

  async save(draft: Draft) {
    await sequelize.query(`
      INSERT INTO event_import_drafts (source, external_id, starts_at, ends_at, snapshot, last_checked_at, created_at, updated_at)
      VALUES ($source, $id, $start, $end, CAST($snapshot AS jsonb), now(), now(), now())
      ON CONFLICT (source, external_id) DO UPDATE SET
        starts_at = excluded.starts_at, ends_at = excluded.ends_at, snapshot = excluded.snapshot,
        review_status = 'pending', last_checked_at = now(), updated_at = now()
    `, {
      bind: {
        source: draft.source, id: draft.event.externalId, start: draft.startsAt,
        end: draft.endsAt, snapshot: JSON.stringify(draft),
      },
      transaction: this.transaction, logging: false,
    })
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
        ["santa fe", "santa fe de la vera cruz"].includes(identityText(place.city)) &&
        identityText(place.province) === "santa fe")
      return candidates.length === 1 ? candidates[0] : null
    })
  })
}

export async function closeImportDatabase() {
  await sequelize.close()
}

import { config } from "../../config/config"
import type Event from "../../models/event.model"
import { normalizeEventText } from "../../utils/normalize-event-text"
import { publicationIssues } from "../imported-event.service"
import { sourceImageUrl } from "./source-http"
import type { Draft } from "./event-import.service"

export function importPolicy() {
  const authorizedSources = new Set(config.eventImportAutoPublishSources.split(",").map((item) => item.trim()).filter(Boolean))
  for (const item of authorizedSources) {
    const [source, origin] = item.split("=")
    if (!/^[a-z0-9-]+$/.test(source) || !origin || !URL.canParse(origin) ||
      new URL(origin).protocol !== "https:" || new URL(origin).origin !== origin || item !== `${source}=${origin}`) {
      throw new Error("EVENT_IMPORT_AUTO_PUBLISH_SOURCES requires comma-separated source=https://origin pairs")
    }
  }

  function authorizedOrigin(draft: Draft) {
    const { origin } = new URL(draft.event.originalUrl)
    return authorizedSources.has(`${draft.source}=${origin}`) ? origin : undefined
  }

  function authorizedImage(draft: Draft) {
    if (draft.unavailable || draft.event.status === "cancelled" || draft.event.status === "postponed") return undefined
    const image = sourceImageUrl(draft.event.imageUrl, draft.event.originalUrl)
    if (image && new URL(image).origin === authorizedOrigin(draft)) return image
    return undefined
  }

  const raw: unknown = config.eventImportCategoryMap ? JSON.parse(config.eventImportCategoryMap) : {}
  if (!raw || Array.isArray(raw) || typeof raw !== "object" ||
    Object.values(raw).some((value) => typeof value !== "string" || !value.trim() || value.length > 255)) {
    throw new Error("EVENT_IMPORT_CATEGORY_MAP must map source categories to nonempty category strings")
  }
  const categoryMap = new Map([["musica", "music"], ...Object.entries(raw).map(
    ([name, value]): [string, string] => [normalizeEventText(name), (value as string).trim()],
  )])
  return {
    authorizedImage,
    category(value?: string) {
      return categoryMap.get(normalizeEventText(value)) ?? value
    },
    reasons(event: Event, draft: Draft) {
      const reasons = publicationIssues(event)
      const origin = authorizedOrigin(draft)
      if (!origin || event.sourceType !== "official" || !event.sourceUrl || !URL.canParse(event.sourceUrl) ||
          new URL(event.sourceUrl).origin !== origin) reasons.push("source_not_authorized")
      if (draft.unavailable) reasons.push("source_unavailable")
      if (draft.event.status === "cancelled" || draft.event.status === "postponed") reasons.push(`source_${draft.event.status}`)
      if (event.imageUrl && event.imageUrl !== authorizedImage(draft)) reasons.push("image_requires_manual_authorization")
      if (draft.scheduleType === "unknown" || !event.scheduleType || event.scheduleType === "unknown") {
        reasons.push("schedule_unconfirmed")
        if (!event.startDate && !draft.startsAt) reasons.push(draft.event.start ? "start_time_missing_or_invalid" : "start_missing")
        if (!event.endDate && !draft.endsAt) reasons.push(draft.event.end ? "end_time_missing_or_invalid" : "end_missing")
      }
      if (!event.locationSource) {
        reasons.push("location_not_verified")
        const result = draft.geocodingResult
        if (result?.status === "error") reasons.push(`geocoding_${result.failure.reason}`)
        if (result?.status === "ambiguous" || result?.status === "not_found") reasons.push(`geocoding_${result.status}`)
      }
      if (event.endDate && event.endDate.getTime() <= Date.now()) reasons.push("expired")
      return reasons
    },
  }
}

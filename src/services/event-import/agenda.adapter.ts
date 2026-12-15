import { load } from "cheerio"
import type { EventSourceAdapter, SourceEvent } from "../../interfaces/event-source-adapter.interface"
import { normalizeEventText } from "../../utils/normalize-event-text"
import { inspectScheduleDescription, reportedDatedSessions } from "./event-schedule"
import { sourceImageUrl, type ReadSource } from "./source-http"

export const agendaListing = "https://agenda.santafeciudad.gov.ar/eventos/"

export function agendaUrl(value: string | undefined, base: URL) {
  if (!value) return undefined
  let url
  try {
    url = new URL(value, base)
  } catch {
    return undefined
  }
  if (url.origin !== base.origin || url.username || url.password || !/\/evento\/[^/]+\/?$/.test(url.pathname)) return undefined
  return url.origin + url.pathname.replace(/\/?$/, "/")
}

export function textValue(value: unknown) {
  if (typeof value !== "string") return undefined
  const text = value.replace(/\s+/g, " ").trim()
  return text && !/^[—–-]$/.test(text) ? text : undefined
}

export function descriptionText(elements: ReturnType<ReturnType<typeof load>>) {
  const body = elements.clone()
  body.find("script, style, template, iframe, noscript").remove()
  body.find("br").replaceWith("\n")
  body.find("div, p, li, section, blockquote, h1, h2, h3, h4, h5, h6").before("\n").after("\n")
  const text = body.text().replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ")
    .replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim()
  return textValue(text) ? text : undefined
}

export function renderedDescription(value: unknown) {
  return typeof value === "string" && value.trim() ? descriptionText(load(value, {}, false).root()) : undefined
}

type JsonObject = Record<string, unknown>

export function object(value: unknown): JsonObject {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : {}
}

function schemaEvent($: ReturnType<typeof load>): JsonObject {
  for (const script of $('script[type="application/ld+json"]').toArray()) {
    let parsed
    try {
      parsed = JSON.parse($(script).text())
    } catch {
      continue
    }
    const graph = object(parsed)["@graph"]
    const nodes = Array.isArray(graph) ? graph : Array.isArray(parsed) ? parsed : [parsed]
    const match = nodes.map(object).find((node) => [node["@type"]].flat().some(
      (type) => typeof type === "string" && /(?:^|\/)Event$/.test(type),
    ))
    if (match) return match
  }
  return {}
}

const months = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"]

export function displayedDates(value?: string) {
  return [...(value ?? "").matchAll(/(\d{1,2})\s+(?:de\s+)?(\p{L}+)(?:,|\s+de)\s*(\d{4})/gu)].flatMap(([, day, month, year]) => {
    const index = months.indexOf(month.toLowerCase())
    return index < 0 ? [] : [`${year}-${String(index + 1).padStart(2, "0")}-${day.padStart(2, "0")}`]
  })
}

function displayedTimes(value?: string) {
  return [...(value ?? "").matchAll(/\b(\d{1,2}):(\d{2})\s*(am|pm)?/gi)].map(([, hour, minute, meridiem]) => {
    const hours = meridiem ? Number(hour) % 12 + (meridiem.toLowerCase() === "pm" ? 12 : 0) : Number(hour)
    return `${String(hours).padStart(2, "0")}:${minute}`
  })
}

export function parseAgendaDetail(html: string, url: string): SourceEvent | undefined {
  const $ = load(html)
  const schema = schemaEvent($)
  const detail = $(".evento-detalle")
  const title = textValue(schema.name) ?? textValue(detail.find(".evento-titulo").text())
  if (!title) return undefined
  const sections = new Map<string, string>()
  detail.find(".evento-descripcion").each((_index, element) => {
    const heading = normalizeEventText($(element).children("h3").text())
    const value = textValue($(element).children("div").text())
    if (value) sections.set(heading, value)
  })
  const schedule = textValue(detail.find(".evento-cuando p").eq(1).text().replace(/^\s*Hora:\s*/i, ""))
  const dates = displayedDates(detail.find(".evento-cuando p").first().text())
  const times = displayedTimes(schedule)
  const begins = textValue(schema.startDate) ?? (dates[0] && (times[0] ? `${dates[0]}T${times[0]}` : dates[0]))
  const endDay = dates[1] ?? dates[0]
  const finishes = textValue(schema.endDate) ?? (endDay && (times[1] ? `${endDay}T${times[1]}` : dates[1]))
  const end = begins === finishes ? undefined : finishes
  const narrative = sections.get("descripcion")
  const description = detail.find(".evento-descripcion")
    .filter((_index, element) => normalizeEventText($(element).children("h3").text()) === "descripcion")
    .children("div")
  const fullDescription = descriptionText(description)
  const { dailyHours: describedHours, needsReview } = inspectScheduleDescription(fullDescription ?? narrative, schedule)
  const location = object(schema.location)
  const price = sections.get("costo")
  const ticket = narrative?.match(/\bEntrada:\s*(\$[^.\n]+?)(?=\s+(?:Más información|Informes)|[.\n]|$)/i)?.[1]
  const statusValue = textValue(schema.eventStatus)?.split("/").pop()
  const statuses: Record<string, SourceEvent["status"]> = {
    EventCancelled: "cancelled", EventPostponed: "postponed", EventRescheduled: "rescheduled", EventScheduled: "scheduled",
  }
  const status = (/^(?:(?:evento\s+)?(?:cancelado|cancelada|suspendido|suspendida)\b|(?:se cancela|se suspende)\b)/i.test(narrative ?? "") ||
     /\b(?:evento|función|actividad)\s+(?:cancelad[oa]|suspendid[oa])\b/i.test(title) ? "cancelled" : statuses[statusValue ?? ""])
  // Date ranges in Events Manager are also used for exhibitions and daily opening hours.
  const multiday = Boolean(begins && end && begins.slice(0, 10) !== end.slice(0, 10))
  const continuous = multiday && /\b(?:ininterrumpid[oa]|sin interrupciones|abierto las 24 horas)\b/i.test(narrative ?? "")
  const sessions = multiday && /\b(?:todos los d[ií]as|cada d[ií]a|lunes a|martes a|s[aá]bados|domingos|podr[aá] visitarse|horarios|funciones)\b|\b\d{1,2}\/\d{1,2}:/i.test(narrative ?? "")
  const dailyHours = multiday && !continuous ? describedHours : undefined
  const subEvents = [schema.subEvent].flat().map(object)
  const explicitSessions = subEvents.flatMap((item) => {
    const start = textValue(item.startDate)
    const end = textValue(item.endDate)
    return start && end ? [{ start, end }] : []
  })
  const dateLabels = description.find("strong, b").map((_index, element) => $(element).text()).get()
    .filter((label) => /^\s*[·•-]?\s*\d{1,2}\/\d{1,2}\s*:\s*$/.test(label))
  const datedSessions = !continuous && !dailyHours && !needsReview && !/\bhorarios?\b/i.test(fullDescription ?? narrative ?? "")
    ? reportedDatedSessions(dateLabels, begins, end, times) : undefined
  const id = $(".em-event-single").attr("class")?.match(/\bem-event-(\d+)\b/)?.[1]
  const canonical = agendaUrl($('link[rel="canonical"]').attr("href"), new URL(url)) ?? url
  const image = detail.find(".evento-imagen img").first()
  const imageUrl = [
    ...[schema.image].flat().flatMap((entry) => [entry, object(entry).contentUrl, object(entry).url]),
    image.attr("data-src"), image.attr("src"),
  ].map((entry) => sourceImageUrl(entry, url)).find(Boolean)
  return {
    externalId: id ?? canonical, originalUrl: canonical, title,
    description: fullDescription ?? renderedDescription(schema.description),
    category: textValue(detail.find(".evento-categorias a").map((_i, el) => $(el).text()).get().join(", ")),
    venue: textValue(location.name) ?? textValue(detail.find(".evento-donde a").first().text()),
    address: textValue(object(location.address).streetAddress) ??
      textValue(detail.find(".evento-donde p").eq(1).text()),
    organizer: textValue(object(schema.organizer).name) ?? sections.get("organizador"),
    imageUrl, price: ticket ?? price,
    start: begins, end, schedule, status,
    dailyHours, scheduleNeedsReview: multiday && !continuous && needsReview ? true : undefined,
    sessions: explicitSessions.length === subEvents.length && explicitSessions.length ? explicitSessions : datedSessions,
    timing: continuous ? "continuous" : dailyHours ? "daily" : sessions ? "separate_sessions" : multiday ? "unconfirmed_multiday" : undefined,
    notes: ticket && price && /^gratuito$/i.test(price) ? ["conflicting_price"] : undefined,
  }
}

export function agendaAdapter(read: ReadSource, maxPages: number, listing = new URL(agendaListing)): EventSourceAdapter {
  async function detail(url: string) {
    const response = await read(url)
    if ([404, 410].includes(response.status)) return "unavailable" as const
    if (response.status !== 200) throw new Error(`HTTP ${response.status}`)
    const event = parseAgendaDetail(response.body, url)
    if (!event) throw new Error("event detail format unrecognized")
    return event
  }

  return {
    id: "santa-fe-agenda",
    async list() {
      const events: SourceEvent[] = []
      const warnings: string[] = []
      const urls = new Set<string>()
      let page = listing.href
      for (let index = 0; index < maxPages && page; index++) {
        const response = await read(page)
        if (response.status !== 200) throw new Error(`HTTP ${response.status} for ${page}`)
        const $ = load(response.body)
        $(".em-event.em-item[data-href]").each((_i, el) => {
          const url = agendaUrl($(el).attr("data-href"), new URL(page))
          if (url) urls.add(url)
        })
        if (index === 0 && !urls.size) throw new Error("no events or listing format unrecognized")
        const next = $(".em-pagination a.next.page-numbers").first().attr("href")
        const nextUrl = next && URL.canParse(next, page) ? new URL(next, page) : undefined
        page = nextUrl?.origin === listing.origin && !nextUrl.username && !nextUrl.password &&
          nextUrl.pathname.replace(/\/$/, "") === listing.pathname.replace(/\/$/, "") &&
          /^\d+$/.test(nextUrl.searchParams.get("pno") ?? "") ? nextUrl.href : ""
      }
      if (page) warnings.push("agenda_page_limit_reached")
      for (const url of urls) {
        try {
          const event = await detail(url)
          if (event === "unavailable") throw new Error("event detail unavailable")
          events.push(event)
        } catch (error) {
          warnings.push(`detail_failed: ${url}: ${(error as Error).message}`)
        }
      }
      return { events, warnings, rejected: urls.size - events.length }
    },
    revisit(event) {
      const url = agendaUrl(event.originalUrl, listing)
      if (!url) throw new Error("invalid agenda detail URL")
      return detail(url)
    },
  }
}

import Boom from "@hapi/boom"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { config } from "../config/config"
import type { EventSourceAdapter, SourceEvent } from "../interfaces/event-source-adapter.interface"
import { agendaAdapter, agendaListing, parseAgendaDetail } from "../services/event-import/agenda.adapter"
import { capitalCulturalAdapter, cultureHome } from "../services/event-import/capital-cultural.adapter"
import { Draft, ImportStore, importEvents, normalizeEvent } from "../services/event-import/event-import.service"
import { municipalGeocoder } from "../services/event-import/municipal-geocoding"
import { municipalSources } from "../services/event-import/municipal-sources"
import { createMunicipalReader, ReadSource } from "../services/event-import/source-http"

import * as places from "../services/geocoding/geocoding.service"

const fairUrl = new URL("/evento/feria/", agendaListing).href
const exhibitionUrl = new URL("/evento/muestra/", agendaListing).href
const venueUrl = new URL("museos-y-salas/museo/", cultureHome).href
const proposalUrl = venueUrl + "#ccp-propuesta-32517"
const apiUrl = new URL("wp-json/wp/v2/cc_propuesta/32517", cultureHome).href
const fixture = (file: string) => readFileSync(join(__dirname, "fixtures", "event-import", file), "utf8")
const fair = () => parseAgendaDetail(fixture("agenda-fair.html"), fairUrl)!
const card = (url: string) => `<div class="em-event em-item" data-href="${url}"></div>`

function source(pages: Record<string, string>): ReadSource {
  return async (url) => ({
    status: url in pages ? 200 : 404,
    body: pages[url] ?? "",
  })
}

it("tries the other municipal query after a timeout and verifies the abbreviated street against the returned address", async () => {
  const city = "Santa Fe"
  const place = {
    placeId: "geoapify:venue1", geocodingProvider: "geoapify", latitude: -31.6381, longitude: -60.6902,
    location: "Bulevar Gálvez 1150, Santa Fe, Argentina", city, province: city, countryCode: "AR",
    timezone: "America/Argentina/Buenos_Aires", precision: "exact" as const,
  }
  const georef = jest.replaceProperty(config, "georefEnabled", false)
  const search = jest.spyOn(places, "searchPlaces")
    .mockRejectedValueOnce(Boom.gatewayTimeout())
    .mockResolvedValueOnce({ status: "confirmation_required", results: [place] })
  try {
    const event = { ...fair(), address: "Bv. Gálvez 1150", venue: "Estación Belgrano" }
    expect(await municipalGeocoder()(event)).toEqual({ status: "success", place })
    const query = { address: "Boulevard Gálvez 1150", city, province: city, countryCode: "AR" }
    expect(search).toHaveBeenNthCalledWith(1, query, { preserveFailure: true })
    expect(search).toHaveBeenNthCalledWith(2, { ...query, venueName: event.venue }, { preserveFailure: true })
  } finally {
    search.mockRestore()
    georef.restore()
  }
})

it("prioritizes JSON-LD and reads missing fields from the municipal detail", () => {
  const event = fair()
  expect(event).toMatchObject({ externalId: "1601", category: "Feria", price: "Gratuito" })
  expect(normalizeEvent(event)).toMatchObject({
    startsAt: "2026-12-08T19:00:00.000Z", endsAt: "2026-12-09T00:00:00.000Z", missingFields: ["organizer"],
  })
})

it("keeps the full visible Agenda description when JSON-LD contains an excerpt", () => {
  const first = "Texto de la muestra fotográfica. ".repeat(30).trim()
  const last = "La actividad incluye una visita guiada & un taller."
  const html = fixture("agenda-exhibition.html")
    .replace("La exposición se visita de martes a viernes entre las 9 y las 13.",
      `<p>${first}</p><script>ignored()</script><p>La actividad incluye una visita guiada &amp; un taller.</p>`)
    + '<script type="application/ld+json">{"@type":"Event","description":"Extracto de la muestra"}</script>'
  expect(parseAgendaDetail(html, exhibitionUrl)?.description).toBe(`${first}\n\n${last}`)
})

it("keeps ambiguous date ranges and expands explicit visiting days", () => {
  const event = { ...fair(), start: "2026-12-08T20:00", end: "2026-12-10T09:00" }
  expect(normalizeEvent({ ...event, timing: "continuous" })).toMatchObject({
    startsAt: "2026-12-08T23:00:00.000Z", endsAt: "2026-12-10T12:00:00.000Z",
  })
  expect(normalizeEvent(event)).toMatchObject({ startsAt: "2026-12-08T23:00:00.000Z", issues: ["multiday_schedule_requires_review"] })
  const exhibition = parseAgendaDetail(fixture("agenda-exhibition.html"), exhibitionUrl)!
  expect(exhibition).toMatchObject({ timing: "daily", start: "2026-10-23T09:00" })
  expect(normalizeEvent(exhibition)).toMatchObject({ startsAt: "2026-10-23T12:00:00.000Z", endsAt: "2027-02-05T16:00:00.000Z", scheduleType: "daily", issues: [] })
})

it("reads a separate published hours paragraph without opening the exhibition on weekends", () => {
  const html = fixture("agenda-exhibition.html").replace(
    "La exposición se visita de martes a viernes entre las 9 y las 13.",
    "<p>Muestra de pesebres y adornos.</p><p><strong>Días y horarios:</strong> lunes a viernes de 8 a 18hs</p>",
  ).replace("23 octubre, 2026 - 7 febrero, 2027", "17 diciembre, 2026 - 8 enero, 2027")
  const event = parseAgendaDetail(html, exhibitionUrl)!
  const schedule = normalizeEvent(event)
  expect(schedule).toMatchObject({
    scheduleType: "daily",
    startsAt: "2026-12-17T11:00:00.000Z",
    endsAt: "2027-01-08T21:00:00.000Z",
  })
  expect(schedule.schedule.sessions.map(({ startsAt }) => startsAt.slice(0, 10))).not.toContain("2026-12-19")

  const exception = parseAgendaDetail(
    html.replace("18hs</p>", "18hs</p><p>Excepto feriados.</p>"), exhibitionUrl,
  )!
  expect(normalizeEvent(exception)).toMatchObject({ scheduleType: "unknown", issues: ["multiday_schedule_requires_review"] })
})

it.each([
  "<p>El 24/12 abre de 8 a 12hs.</p>",
  "Excepto feriados.",
  "<section>El 24/12 cierra a las 12.</section>",
  "<br>El 24/12 abre de 8 a 12",
])("leaves weekly schedules with an exception for review (%s)", (exception) => {
  const html = fixture("agenda-exhibition.html").replace(
    "La exposición se visita de martes a viernes entre las 9 y las 13.",
    `<p>Días y horarios: lunes a viernes de 8 a 18hs.</p>${exception}`,
  ).replace("23 octubre, 2026 - 7 febrero, 2027", "17 diciembre, 2026 - 8 enero, 2027")
  const event = parseAgendaDetail(html, exhibitionUrl)!
  expect(event.scheduleNeedsReview).toBe(true)
  expect(normalizeEvent({ ...event, description: "Días y horarios: lunes a viernes de 8 a 18hs" })).toMatchObject({
    scheduleType: "unknown", schedule: { sessions: [] }, issues: ["multiday_schedule_requires_review"],
  })
})

it("can repair a saved description with explicit hours even when the schedule field lacks the weekdays", () => {
  const event = normalizeEvent({
    ...fair(), start: "2026-12-17", end: "2027-01-08", timing: "separate_sessions",
    schedule: "8:00 am - 6:00 pm",
    description: "Muestra de pesebres y adornos. Días y horarios: lunes a viernes de 8 a 18hs",
  })
  expect(event).toMatchObject({ scheduleType: "daily", startsAt: "2026-12-17T11:00:00.000Z" })
  const conflicted = normalizeEvent({
    ...fair(), start: "2026-12-17", end: "2027-01-08", timing: "separate_sessions",
    schedule: "Días y horarios: lunes a viernes de 8 a 18hs",
    description: "El 24/12 abre de 8 a 12hs.",
  })
  expect(conflicted).toMatchObject({ scheduleType: "unknown", schedule: { sessions: [] } })
})

it("applies a common published time only to program dates that cover the event boundaries", () => {
  const html = fixture("agenda-exhibition.html")
    .replace("23 octubre, 2026 - 7 febrero, 2027", "8 diciembre, 2026 - 21 diciembre, 2026")
    .replace("9:00 am - 1:00 pm", "6:00 pm - 8:00 pm")
    .replace("La exposición se visita de martes a viernes entre las 9 y las 13.",
      "<p><strong>· 8/12:</strong> Musical <strong>· 10/12:</strong> Taller <strong>· 21/12:</strong> Feria</p>")
  const parsed = parseAgendaDetail(html, exhibitionUrl)!
  expect(normalizeEvent(parsed)).toMatchObject({
    scheduleType: "specific",
    schedule: { sessions: [
      { startsAt: "2026-12-08T21:00:00.000Z", endsAt: "2026-12-08T23:00:00.000Z" },
      { startsAt: "2026-12-10T21:00:00.000Z", endsAt: "2026-12-10T23:00:00.000Z" },
      { startsAt: "2026-12-21T21:00:00.000Z", endsAt: "2026-12-21T23:00:00.000Z" },
    ] },
  })
  for (const incomplete of [
    html.replace("21/12:", "20/12:"), html.replace("Taller", "Taller a las 17 hs"),
    html.replace("21/12:</strong> Feria</p>", "21/12:</strong> Feria</p>El 21/12 abre de 17 a 19."),
  ]) {
    expect(normalizeEvent(parseAgendaDetail(incomplete, exhibitionUrl)!)).toMatchObject({ scheduleType: "unknown" })
  }
})

it("flags invalid dates instead of filling in a time or storing an inverted interval", () => {
  expect(normalizeEvent({ ...fair(), start: "2026-02-30T10:00", end: undefined })).toMatchObject({
    startsAt: null, endsAt: null, issues: expect.arrayContaining(["start_time_missing_or_invalid"]),
  })
  expect(normalizeEvent({ ...fair(), start: "2026-12-08T10:00", end: "2026-12-08T09:00" })).toMatchObject({
    startsAt: "2026-12-08T13:00:00.000Z", endsAt: null, issues: expect.arrayContaining(["end_before_start"]),
  })
})

it("reads paginated Agenda cards, matches Capital Cultural referrals, and retains cultural program dates", async () => {
  const page2 = agendaListing + "?pno=2"
  const read = source({
    [agendaListing]: card(fairUrl) + card(fairUrl) + `<div class="em-pagination"><a class="next page-numbers" href="${page2}">2</a></div>`,
    [page2]: card(new URL("/evento/borrado/", agendaListing).href),
    [fairUrl]: fixture("agenda-fair.html"),
    [cultureHome]: `<section id="agenda"><a class="cci-card" href="${fairUrl}"></a><a class="cci-card" href="${proposalUrl}"></a></section>`,
    [venueUrl]: fixture("culture-venue.html"),
    [apiUrl]: fixture("culture-proposal.json"),
  })
  const report = await importEvents([agendaAdapter(read, 3), capitalCulturalAdapter(read)])
  expect(report.totals).toMatchObject({ found: 4, new: 2, duplicates: 1, updated: 0, rejected: 1 })
  expect(report.previews[1]).toMatchObject({
    reviewStatus: "pending", startsAt: "2026-10-23T12:00:00.000Z", scheduleType: "daily", issues: ["geocoding_skipped"],
    event: { start: "2026-10-23", end: "2027-02-07", address: "Piedras 7352, barrio Guadalupe" },
  })
})

it("uses the complete WordPress content and falls back to the venue description before the excerpt", async () => {
  const excerpt = { rendered: "<p>Extracto de la propuesta.</p>" }
  const paragraphs = ["Descripción ampliada de la propuesta. ".repeat(25).trim(), "Visita acompañada."]
  const content = { rendered: paragraphs.map((paragraph) => `<p>${paragraph}</p>`).join("") }
  const venue = fixture("culture-venue.html").replace("<dl><dt>Horarios", '<div class="ccp-modal__content">Información de la sede.<br>Traer agua.</div><dl><dt>Horarios')
  const proposalSource = (postContent?: typeof content) => capitalCulturalAdapter(source({
    [cultureHome]: `<section id="agenda"><a class="cci-card" href="${proposalUrl}"></a></section>`,
    [venueUrl]: venue,
    [apiUrl]: JSON.stringify({ id: 32517, excerpt, content: postContent }),
  }))

  const complete = (await proposalSource(content).list()).events[0]
  expect(complete.description).toBe(paragraphs.join("\n\n"))
  const fallback = (await proposalSource().list()).events[0]
  expect(fallback.description).toBe("Información de la sede.\nTraer agua.")
})

it("uses the public Capital Cultural data feed when cards are populated by JavaScript", async () => {
  const feedUrl = new URL("wp-admin/admin-ajax.php?action=cca_eventos", cultureHome).href
  const read = jest.fn(source({
    [cultureHome]: '<ul data-cci="agenda"></ul><script>fetch("/capitalcultural/wp-admin/admin-ajax.php?action=cca_eventos")</script>',
    [feedUrl]: JSON.stringify({ ok: true, now: 100, events: [
      { cc_url: proposalUrl, url: fairUrl, inicio: true, end: 101 },
      { url: exhibitionUrl, inicio: false, end: 105 },
      { url: fairUrl, inicio: true, end: 99 },
    ] }),
    [venueUrl]: fixture("culture-venue.html"), [apiUrl]: fixture("culture-proposal.json"),
  }))
  expect((await capitalCulturalAdapter(read).list()).events).toMatchObject([
    { originalUrl: proposalUrl, dailyHours: { start: "09:00", end: "13:00", weekdays: [2, 3, 4, 5] } },
  ])
  expect(read).not.toHaveBeenCalledWith(fairUrl)
})

it("stores only confirmed individual sessions and their UTC envelope", () => {
  const event = normalizeEvent({
    ...fair(), timing: "separate_sessions",
    start: "2026-12-08", end: "2026-12-13",
    sessions: [
      { start: "2026-12-08T19:00", end: "2026-12-08T20:00" },
      { start: "2026-12-13T20:00", end: "2026-12-13T21:00" },
    ],
  })
  expect(event).toMatchObject({
    scheduleType: "specific", startsAt: "2026-12-08T22:00:00.000Z", endsAt: "2026-12-14T00:00:00.000Z",
    schedule: { startDay: "2026-12-08", endDay: "2026-12-13", sessions: [
      { startsAt: "2026-12-08T22:00:00.000Z", endsAt: "2026-12-08T23:00:00.000Z" },
      { startsAt: "2026-12-13T23:00:00.000Z", endsAt: "2026-12-14T00:00:00.000Z" },
    ] },
  })
})

it("uses configured source URLs for pagination, linked details and the cultural API", async () => {
  const agenda = "https://agenda.example.org/calendario/listado/"
  const culture = "https://cultura.example.org/propuestas"
  const event = "https://agenda.example.org/calendario/evento/feria/"
  const venue = culture + "/museos-y-salas/museo/"
  const proposal = venue + "#ccp-propuesta-32517"
  jest.replaceProperty(config, "eventImportAgendaUrl", agenda)
  jest.replaceProperty(config, "eventImportCapitalCulturalUrl", culture)
  try {
    const read = jest.fn(source({
      [agenda]: card("../evento/feria/") + '<div class="em-pagination"><a class="next page-numbers" href="?pno=2">2</a></div>',
      [agenda + "?pno=2"]: "",
      [event]: fixture("agenda-fair.html"),
      [culture]: `<section id="agenda"><a class="cci-card" href="${event}"></a><a class="cci-card" href="museos-y-salas/museo/#ccp-propuesta-32517"></a></section>`,
      [venue]: fixture("culture-venue.html"),
      [culture + "/wp-json/wp/v2/cc_propuesta/32517"]: fixture("culture-proposal.json"),
    }))
    const report = await importEvents(municipalSources(read))
    expect(report.totals).toMatchObject({ found: 3, new: 2, duplicates: 1, updated: 0, rejected: 0 })
    expect(report.previews.map((draft) => draft.event.originalUrl)).toEqual([event, proposal])
    expect(read).toHaveBeenCalledWith(agenda + "?pno=2")
    expect(read).toHaveBeenCalledWith(culture + "/wp-json/wp/v2/cc_propuesta/32517")
  } finally {
    jest.restoreAllMocks()
  }
})

it.each(["http://agenda.example.org/", "https://user:pass@agenda.example.org/", "not-a-url"])(
  "rejects an invalid URL for a configured municipal source (%s)",
  (value) => {
    jest.replaceProperty(config, "eventImportAgendaUrl", value)
    try {
      expect(() => municipalSources()).toThrow("EVENT_IMPORT_AGENDA_URL must be an absolute HTTPS URL")
    } finally {
      jest.restoreAllMocks()
    }
  },
)

it("reopens changed or removed drafts and retries unresolved geocoding", async () => {
  const drafts = new Map<string, Draft>()
  const store: ImportStore = {
    find: async (_source, id) => drafts.get(id),
    recent: async (_source, _since, exclude) => [...drafts.values()].filter((draft) => !exclude.includes(draft.event.externalId)),
    checked: async () => {},
    isDuplicate: async () => false,
    save: async (draft) => { drafts.set(draft.event.externalId, JSON.parse(JSON.stringify(draft))) },
  }
  let events: SourceEvent[] = [fair()]
  const adapter: EventSourceAdapter = {
    id: "fixture",
    list: async () => ({ events, warnings: [] }),
    revisit: async () => "unavailable",
  }
  const geocode = jest.fn().mockResolvedValueOnce({ status: "error", failure: { reason: "timeout" } }).mockResolvedValue({ status: "ambiguous" })
  expect((await importEvents([adapter], store, geocode)).totals.new).toBe(1)
  expect(drafts.get("1601")?.issues).toContain("geocoding_error")
  expect((await importEvents([adapter], store, geocode)).totals.updated).toBe(1)
  expect((await importEvents([adapter], store, geocode)).totals.unchanged).toBe(1)
  events = [{ ...fair(), status: "cancelled" }]
  expect((await importEvents([adapter], store, geocode)).totals.updated).toBe(1)
  expect(drafts.get("1601")?.issues).toContain("cancelled")
  events = []
  expect((await importEvents([adapter], store, geocode)).totals.updated).toBe(1)
  expect(drafts.get("1601")).toMatchObject({ unavailable: true, reviewStatus: "pending" })
})

it.each([
  { status: 200, body: "<main></main>", warning: "no events or listing format unrecognized", cancelled: false },
  { status: 500, body: "", warning: "HTTP 500", cancelled: true },
])("revisits stored event details after listing HTTP $status", async ({ status, body, warning, cancelled }) => {
  const initial = agendaAdapter(source({
    [agendaListing]: card(fairUrl),
    [fairUrl]: fixture("agenda-fair.html"),
  }), 3)
  const { previews: [draft] } = await importEvents([initial])
  const store: ImportStore = {
    find: jest.fn(),
    recent: jest.fn().mockResolvedValue([draft]),
    checked: jest.fn(),
    isDuplicate: jest.fn(),
    save: jest.fn(),
  }
  const read = jest.fn(async (url: string) => {
    if (url === agendaListing) return { status, body }
    return cancelled
      ? { status: 200, body: fixture("agenda-fair.html").replace("EventScheduled", "EventCancelled") }
      : { status: 410, body: "" }
  })

  const result = await importEvents([agendaAdapter(read, 3)], store)

  expect(read).toHaveBeenCalledWith(fairUrl)
  expect(store.recent).toHaveBeenCalledWith(initial.id, expect.any(Date), [])
  expect(store.save).toHaveBeenCalledWith(expect.objectContaining({
    unavailable: !cancelled,
    reviewStatus: "pending",
    issues: expect.arrayContaining([cancelled ? "cancelled" : "source_unavailable"]),
  }))
  expect(result.sources[0]).toMatchObject({
    found: 0,
    reviewed: 1,
    updated: 1,
    warnings: [expect.stringContaining(warning)],
  })
})

it("applies robots rules on a configured origin and blocks redirects to other domains", async () => {
  const request = jest.spyOn(global, "fetch")
    .mockResolvedValueOnce(new Response("User-agent: *\nDisallow: /evento/privado/"))
    .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://example.com/" } }))
  try {
    const listing = new URL("https://agenda.example.org/listado/")
    const read = createMunicipalReader([listing])
    await expect(read(new URL("/evento/privado/", listing).href)).rejects.toThrow("disallowed by robots.txt")
    await expect(read(listing.href)).rejects.toThrow("unexpected municipal URL or redirect")
    expect(request).toHaveBeenCalledTimes(2)
  } finally {
    request.mockRestore()
  }
})

it("finds the Agenda cover and uses the designated image when structured metadata is invalid", () => {
  const html = fixture("agenda-exhibition.html").replace(
    '<h1 class="evento-titulo">', '<div class="evento-imagen"><img src="/uploads/feria.webp"></div><h1 class="evento-titulo">',
  )
  const meta = (image: unknown) => `<script type="application/ld+json">${JSON.stringify({ "@type": "Event", image })}</script>`
  expect(parseAgendaDetail(html + meta([{ contentUrl: "/uploads/oficial.webp" }]), exhibitionUrl)?.imageUrl)
    .toBe("https://agenda.santafeciudad.gov.ar/uploads/oficial.webp")
  expect(parseAgendaDetail(html + meta(["https://user@example.org/photo.png", "http://example.org/cover.png"]), exhibitionUrl)?.imageUrl)
    .toBe("https://agenda.santafeciudad.gov.ar/uploads/feria.webp")
  expect(parseAgendaDetail(fixture("agenda-exhibition.html"), exhibitionUrl)?.imageUrl).toBeUndefined()
})

it("finds the featured cover on a Capital Cultural proposal", async () => {
  const venue = fixture("culture-venue.html").replace(
    '<h2 class="ccp-modal__title">', '<img class="ccp-modal__image" data-src="/capitalcultural/uploads/cover.webp"><h2 class="ccp-modal__title">',
  )
  const read = source({
    [cultureHome]: `<section id="agenda"><a class="cci-card" href="${proposalUrl}"></a></section>`,
    [venueUrl]: venue,
    [apiUrl]: fixture("culture-proposal.json"),
  })
  expect((await capitalCulturalAdapter(read).list()).events[0].imageUrl)
    .toBe("https://www.santafeciudad.gov.ar/capitalcultural/uploads/cover.webp")
})

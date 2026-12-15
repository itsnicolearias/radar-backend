import { load } from "cheerio"
import type { EventSourceAdapter, SourceEvent } from "../../interfaces/event-source-adapter.interface"
import { agendaListing, agendaUrl, descriptionText, displayedDates, object, parseAgendaDetail, renderedDescription, textValue } from "./agenda.adapter"
import { normalizeEventText } from "../../utils/normalize-event-text"
import { reportedDailyHours } from "./event-schedule"
import { sourceImageUrl, type ReadSource } from "./source-http"

export const cultureHome = "https://www.santafeciudad.gov.ar/capitalcultural/"

export function capitalCulturalAdapter(
  read: ReadSource,
  listing = new URL(cultureHome),
  agendaListingUrl = new URL(agendaListing),
): EventSourceAdapter {
  const root = new URL(listing)
  root.pathname = root.pathname.replace(/\/?$/, "/")
  const agendaFeed = new URL("wp-admin/admin-ajax.php?action=cca_eventos", root)
  const proposalApi = new URL("wp-json/wp/v2/cc_propuesta/", root)
  const venuePath = new URL("museos-y-salas/", root).pathname
  const origins = new Set([root.origin])
  if (["www.santafeciudad.gov.ar", "santafeciudad.gov.ar"].includes(root.host)) {
    origins.add("https://www.santafeciudad.gov.ar")
    origins.add("https://santafeciudad.gov.ar")
  }

  function cultureProposal(value: string) {
    if (!URL.canParse(value, root.href)) return undefined
    const url = new URL(value, root)
    const id = url.hash.match(/^#ccp-propuesta-(\d+)$/)?.[1]
    if (id && origins.has(url.origin) && !url.username && !url.password &&
      url.pathname.startsWith(venuePath) && /^[\w-]+\/$/.test(url.pathname.slice(venuePath.length))) {
      return { url, id }
    }
    return undefined
  }

  async function fetchEvent(originalUrl: string): Promise<SourceEvent | "unavailable"> {
    const agenda = agendaUrl(originalUrl, agendaListingUrl)
    if (agenda) {
      const { status, body } = await read(agenda)
      if ([404, 410].includes(status)) return "unavailable"
      if (status !== 200) throw new Error(`HTTP ${status}`)
      const event = parseAgendaDetail(body, agenda)
      if (!event) throw new Error("agenda detail format unrecognized")
      return { ...event, externalId: agenda }
    }

    const proposal = cultureProposal(originalUrl)
    if (!proposal) throw new Error("unrecognized cultural proposal URL")
    const { id, url } = proposal
    const response = await read(new URL(id, proposalApi).href)
    if ([404, 410].includes(response.status)) return "unavailable"
    if (response.status !== 200) throw new Error(`proposal API HTTP ${response.status}`)
    const post = object(JSON.parse(response.body))
    if (String(post.id) !== id) throw new Error("proposal API returned an unexpected ID")

    const venuePage = new URL(url)
    venuePage.hash = ""
    const venue = await read(venuePage.href)
    if (venue.status !== 200) throw new Error(`venue page HTTP ${venue.status}`)
    const $ = load(venue.body)
    const share = $("[data-ccp-share-url]").filter((_i, el) => $(el).attr("data-ccp-share-url")?.endsWith(url.hash) ?? false).first()
    const modal = share.closest(".ccp-modal")
    if (!modal.length) throw new Error("cultural proposal detail unrecognized")
    const field = (key: string) => textValue(modal.find(`.ccp-modal__${key}`).first().text())
    const readDetails = (scope: ReturnType<typeof $>, label: string) => textValue(
      scope.find("dt").filter((_i, el) => normalizeEventText($(el).text()) === label).first().next("dd").text(),
    )
    const description = renderedDescription(object(post.content).rendered) ??
      descriptionText(modal.find(".ccp-modal__content").first()) ??
      renderedDescription(object(post.excerpt).rendered)
    const dateLabel = textValue(modal.find(".ccp-meta__fecha").text())
    const [start, end] = displayedDates(dateLabel)
    const hours = readDetails(modal, "horarios")
    const state = normalizeEventText(modal.find(".ccp-estado").text())
    const status = /cancelad|suspendid/.test(state) ? "cancelled" : /postergad/.test(state) ? "postponed" : undefined
    const image = modal.find("img.ccp-modal__image, .ccp-modal__media img").first()
    const embeddedMedia = [object(post._embedded)["wp:featuredmedia"]].flat().map(object)
    const imageUrl = [image.attr("data-src"), image.attr("src"), ...embeddedMedia.map((media) => media.source_url)]
      .map((value) => sourceImageUrl(value, venuePage.href)).find(Boolean)
    return {
      externalId: id, originalUrl: url.href, title: field("title"), description, imageUrl,
      category: field("kicker"), venue: field("espacio"),
      address: readDetails(modal, "direccion") ?? readDetails($.root(), "direccion"),
      organizer: readDetails(modal, "organizador"),
      price: readDetails(modal, "entrada") ?? readDetails(modal, "costo"),
      schedule: [dateLabel, hours].filter(Boolean).join(" · ") || undefined,
      start, end, status, dailyHours: reportedDailyHours(hours),
      timing: end ? (/\ba viernes\b|\bs[áa]bados\b/i.test(hours ?? "") ? "separate_sessions" : "unconfirmed_multiday") : undefined,
    }
  }

  return {
    id: "santa-fe-capital-cultural",
    async list() {
      const response = await read(listing.href)
      if (response.status !== 200) throw new Error(`HTTP ${response.status} for ${listing.href}`)
      const $ = load(response.body)
      const urls = new Set<string>()
      const addUrl = (href?: string) => {
        if (!href || !URL.canParse(href, root.href)) return false
        const link = new URL(href, root)
        const url = agendaUrl(link.href, agendaListingUrl) ?? cultureProposal(link.href)?.url.href
        if (!url) return false
        urls.add(url)
        return true
      }
      $("#agenda a.cci-card[href]").each((_i, el) => { addUrl($(el).attr("href")) })
      if (!urls.size && $('[data-cci="agenda"]').length && response.body.includes("action=cca_eventos")) {
        const feed = await read(agendaFeed.href)
        if (feed.status !== 200) throw new Error(`Capital Cultural agenda feed HTTP ${feed.status}`)
        const data = object(JSON.parse(feed.body))
        if (data.ok !== true || !Array.isArray(data.events)) throw new Error("cultural agenda feed format unrecognized")
        const now = typeof data.now === "number" ? data.now : Date.now() / 1000
        const upcoming = data.events.map(object).filter((item) => typeof item.end === "number" && item.end > now &&
          ("inicio" in item ? item.inicio === true : Array.isArray(item.categories) && item.categories.includes("Cultura")))
        for (const item of upcoming.slice(0, 50)) addUrl(textValue(item.cc_url)) || addUrl(textValue(item.url))
        if (!upcoming.length) return { events: [], warnings: [] }
      }
      if (!urls.size) throw new Error("no events or cultural agenda format unrecognized")
      const events: SourceEvent[] = []
      const warnings: string[] = []
      for (const url of urls) {
        try {
          const event = await fetchEvent(url)
          if (event === "unavailable") throw new Error("proposal unavailable")
          events.push(event)
        } catch (error) {
          warnings.push(`detail_failed: ${url}: ${(error as Error).message}`)
        }
      }
      return { events, warnings, rejected: urls.size - events.length }
    },
    revisit: (event) => fetchEvent(event.originalUrl),
  }
}

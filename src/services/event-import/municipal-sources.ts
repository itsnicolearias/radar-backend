import { config } from "../../config/config"
import { agendaAdapter, agendaListing } from "./agenda.adapter"
import { capitalCulturalAdapter, cultureHome } from "./capital-cultural.adapter"
import { createMunicipalReader, type ReadSource } from "./source-http"

function sourceUrl(value: string, variable: string) {
  const url = URL.canParse(value) ? new URL(value) : undefined
  if (!url || url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw new Error(`${variable} must be an absolute HTTPS URL without credentials or a fragment`)
  }
  return url
}

export function municipalSources(read?: ReadSource) {
  const agenda = sourceUrl(config.eventImportAgendaUrl ?? agendaListing, "EVENT_IMPORT_AGENDA_URL")
  const culture = sourceUrl(config.eventImportCapitalCulturalUrl ?? cultureHome, "EVENT_IMPORT_CAPITAL_CULTURAL_URL")
  const readSource = read ?? createMunicipalReader([agenda, culture])

  const responses = new Map<string, Awaited<ReturnType<typeof readSource>>>()
  const readOnce: ReadSource = async (url) => {
    const cached = responses.get(url)
    if (cached) return cached
    const response = await readSource(url)
    responses.set(url, response)
    return response
  }

  return [agendaAdapter(readOnce, config.eventImportAgendaPages, agenda), capitalCulturalAdapter(readOnce, culture, agenda)]
}

import { config } from "../../config/config"
import { agendaAdapter } from "./agenda.adapter"
import { capitalCulturalAdapter } from "./capital-cultural.adapter"
import { createMunicipalReader } from "./source-http"

export function municipalSources(read = createMunicipalReader()) {
  const responses = new Map<string, Awaited<ReturnType<typeof read>>>()
  const readOnce: typeof read = async (url) => {
    const cached = responses.get(url)
    if (cached) return cached
    const response = await read(url)
    responses.set(url, response)
    return response
  }

  return [agendaAdapter(readOnce, config.eventImportAgendaPages), capitalCulturalAdapter(readOnce)]
}

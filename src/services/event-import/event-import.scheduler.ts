import { config } from "../../config/config"
import logger from "../../utils/logger"
import { runStoredImport } from "./event-import.postgres"
import { municipalSources } from "./municipal-sources"

export function startEventImportScheduler() {
  if (!config.eventImportScheduleEnabled || !config.eventImportSourcesEnabled) return
  let timer: NodeJS.Timeout
  let active: Promise<void> | undefined
  let stopped = false

  function schedule() {
    timer = setTimeout(() => {
      active = Promise.resolve()
        .then(() => runStoredImport(municipalSources()))
        .then((result) => logger.info("Municipal event import", result))
        .catch((error) => logger.error("Municipal event import failed", error))
        .finally(() => {
          if (!stopped) schedule()
        })
    }, config.eventImportIntervalMinutes * 60_000)
    timer.unref()
  }

  schedule()
  return async () => {
    stopped = true
    clearTimeout(timer)
    await active
  }
}

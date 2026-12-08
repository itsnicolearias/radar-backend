import { readFile } from "node:fs/promises"
import { parseArgs } from "node:util"
import { config } from "../config/config"
import { importEvents } from "../services/event-import/event-import.service"
import { municipalSources } from "../services/event-import/municipal-sources"
import type { ReadSource, SourceResponse } from "../services/event-import/source-http"

async function main() {
  const { values } = parseArgs({ options: {
    "dry-run": { type: "boolean" },
    "snapshot": { type: "string" },
  } })
  if (values.snapshot && !values["dry-run"]) throw new Error("--snapshot requires --dry-run")
  let read: ReadSource | undefined
  if (values.snapshot) {
    const pages: Record<string, SourceResponse> = JSON.parse(await readFile(values.snapshot, "utf8"))
    read = async (url) => {
      const page = pages[url]
      if (!page) throw new Error(`URL not in snapshot: ${url}`)
      return page
    }
  }

  const adapters = municipalSources(read)
  if (values["dry-run"]) {
    const result = await importEvents(adapters)
    process.stdout.write(JSON.stringify({ mode: "dry-run", ...result }, null, 2) + "\n")
    if (result.sources.some((source) => source.rejected || source.warnings.some((warning) => warning.startsWith("source_failed:")))) {
      process.exitCode = 1
    }
    return
  }

  if (!config.eventImportSourcesEnabled) throw new Error("Set EVENT_IMPORT_SOURCES_ENABLED=true after reviewing source access terms")
  if (!(config.env === "test" ? config.dbTestUrl : config.dbUrl)) throw new Error("A database URL is required")
  const { runStoredImport, closeImportDatabase } = await import("../services/event-import/event-import.postgres")
  try {
    const result = await runStoredImport(adapters)
    process.stdout.write(JSON.stringify(result, null, 2) + "\n")
    if ("sources" in result && result.sources.some((source) =>
      source.rejected || source.warnings.some((warning) => warning.startsWith("source_failed:")),
    )) process.exitCode = 1
  } finally {
    await closeImportDatabase()
  }
}

main().catch((error: Error) => {
  process.stderr.write(error.message + "\n")
  process.exitCode = 1
})

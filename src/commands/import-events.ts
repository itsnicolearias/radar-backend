import { readFile } from "node:fs/promises"
import { parseArgs } from "node:util"
import { config } from "../config/config"
import { importEvents } from "../services/event-import/event-import.service"
import { municipalSources } from "../services/event-import/municipal-sources"
import type { ReadSource, SourceResponse } from "../services/event-import/source-http"

async function main() {
  const { values } = parseArgs({
    options: {
      summary: { type: "boolean" },
      "dry-run": { type: "boolean" },
      repair: { type: "boolean" },
      snapshot: { type: "string" },
    },
  })
  if (values.snapshot && values.repair) throw new Error("--snapshot cannot be used with --repair")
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

  const adapters = values.repair ? [] : municipalSources(read)
  if (values["dry-run"] && !values.repair) {
    const result = await importEvents(adapters)
    report("dry-run", result, values.summary)
    return
  }

  if (!values["dry-run"] && !config.eventImportSourcesEnabled)
    throw new Error("Set EVENT_IMPORT_SOURCES_ENABLED=true after reviewing source access terms")
  if (!(config.env === "test" ? config.dbTestUrl : config.dbUrl)) throw new Error("A database URL is required")
  const { runStoredImport, closeImportDatabase } = await import("../services/event-import/event-import.postgres")
  try {
    const result = await runStoredImport(adapters, { repair: values.repair, dryRun: values["dry-run"] })
    if ("sources" in result)
      report(values["dry-run"] ? "repair-dry-run" : values.repair ? "repair" : "import", result, values.summary)
    else process.stdout.write(JSON.stringify(result) + "\n")
  } finally {
    await closeImportDatabase()
  }
}

function report(mode: string, result: Awaited<ReturnType<typeof importEvents>>, summary = false) {
  const sources = result.sources.map(({ warnings, ...row }) => ({
    ...row,
    warningCount: warnings.length,
    partial: Boolean(row.rejected || row.sourceErrors || row.geocodingErrors),
  }))
  const partial = sources.some((row) => row.partial)
  const output = JSON.stringify({ mode, partial, ...(summary ? { sources } : result) }, null, 2)
  process.stdout.write(summary ? "    " + output.replace(/\n/g, "\n    ") + "\n" : output + "\n")
  if (partial) process.exitCode = 1
}

main().catch((error: Error) => {
  process.stderr.write(
    (process.argv.includes("--summary")
      ? "Import failed. Check authorization, source and database settings."
      : error.message) + "\n"
  )
  process.exitCode = 1
})

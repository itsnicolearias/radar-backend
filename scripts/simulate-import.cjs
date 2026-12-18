// Start a new offline process for each scheduled slot. No database or live source is used.
const { readFileSync, mkdtempSync, writeFileSync, rmSync } = require("node:fs")
const { tmpdir } = require("node:os")
const { join } = require("node:path")
const { execFileSync } = require("node:child_process")
const assert = require("node:assert/strict")
const agenda = "https://agenda.santafeciudad.gov.ar/eventos/"
const culture = "https://www.santafeciudad.gov.ar/capitalcultural/"
const fair = new URL("/evento/feria/", agenda).href
const page = (body) => ({ status: 200, body })
const pages = {
  [agenda]: page(`<div class="em-event em-item" data-href="${fair}"></div>`),
  [fair]: page(readFileSync("src/tests/fixtures/event-import/agenda-fair.html", "utf8")),
  [culture]: page(`<section id="agenda"><a class="cci-card" href="${fair}"></a></section>`),
}
const workflow = readFileSync(".github/workflows/import-events.yml", "utf8")
const cron = workflow.match(/cron: '([^']+)'/)[1]
assert.equal(cron, "0 11 * * 1,4")
const directory = mkdtempSync(join(tmpdir(), "radar-import-"))
try {
  const snapshot = join(directory, "pages.json")
  writeFileSync(snapshot, JSON.stringify(pages))
  for (const day of [14, 17]) {
    const slot = new Date(Date.UTC(2026, 11, day, 11))
    assert.ok(cron.endsWith("1,4") && [1, 4].includes(slot.getUTCDay()))
    assert.equal(slot.toLocaleTimeString("es-AR", { timeZone: "America/Argentina/Cordoba", hour12: false }), "08:00:00")
    const output = execFileSync(
      process.execPath,
      ["dist/commands/import-events.js", "--dry-run", "--summary", "--snapshot", snapshot],
      {
        env: {
          NODE_ENV: "test",
          EVENT_IMPORT_AGENDA_URL: agenda,
          EVENT_IMPORT_CAPITAL_CULTURAL_URL: culture,
          EVENT_IMPORT_SOURCES_ENABLED: "false",
        },
        encoding: "utf8",
      }
    )
    const result = JSON.parse(output)
    assert.equal(result.partial, false)
    assert.equal(result.sources[0].new, 1)
    assert.equal(result.sources[1].duplicates, 1)
    assert.ok(!output.includes("previews"))
    process.stdout.write(slot.toISOString() + " OK\n")
  }
} finally {
  rmSync(directory, { force: true, recursive: true })
}

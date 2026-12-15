import robotsParser from "robots-parser"

const userAgent = "RadarEventImporter"
const maxBody = 3_000_000
const municipalOrigins = ["https://agenda.santafeciudad.gov.ar", "https://www.santafeciudad.gov.ar", "https://santafeciudad.gov.ar"]

export type SourceResponse = { status: number; body: string }
export type ReadSource = (_url: string) => Promise<SourceResponse>

export function sourceImageUrl(value: unknown, page: string) {
  if (typeof value !== "string" || !value.trim() || !URL.canParse(value, page)) return undefined
  const url = new URL(value, page)
  return url.protocol === "https:" && !url.username && !url.password && url.href.length <= 2048
    ? url.href : undefined
}

export function createMunicipalReader(sources: URL[] = []): ReadSource {
  const allowedOrigins = new Set([...municipalOrigins, ...sources.map((url) => url.origin)])
  const rules = new Map<string, ReturnType<typeof robotsParser>>()
  const unavailable = new Map<string, number>()
  let nextRequest = 0

  async function request(url: URL, robots: boolean, redirects = 0): Promise<SourceResponse> {
    if (url.protocol !== "https:" || !allowedOrigins.has(url.origin) || url.username || url.password || redirects > 3) {
      throw new Error("unexpected municipal URL or redirect")
    }
    const blocked = unavailable.get(url.origin)
    if (blocked) throw new Error(`municipal access paused after HTTP ${blocked}`)
    if (!robots) {
      if (!rules.has(url.origin)) {
        const robotsUrl = new URL("/robots.txt", url)
        const response = await request(robotsUrl, true)
        if (response.status !== 200 && response.status !== 404) {
          throw new Error(`robots.txt unavailable (HTTP ${response.status})`)
        }
        rules.set(url.origin, robotsParser(robotsUrl.href, response.status === 200 ? response.body : ""))
      }
      if (rules.get(url.origin)?.isAllowed(url.href, userAgent) === false) throw new Error("disallowed by robots.txt")
    }
    const requestTime = Math.max(nextRequest, Date.now())
    nextRequest = requestTime + 1000
    if (requestTime > Date.now()) await new Promise((resolve) => setTimeout(resolve, requestTime - Date.now()))
    const response = await fetch(url, {
      redirect: "manual", signal: AbortSignal.timeout(8000), headers: { "User-Agent": userAgent },
    })
    const redirect = response.headers.get("location")
    if (redirect && [301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel()
      return request(new URL(redirect, url), robots, redirects + 1)
    }
    if ([403, 429, 503].includes(response.status)) unavailable.set(url.origin, response.status)
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      return { status: response.status, body: "" }
    }
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let body = ""
    let size = 0
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) return { status: response.status, body: body + decoder.decode() }
      size += chunk.value.byteLength
      if (size > maxBody) {
        await reader.cancel()
        throw new Error("municipal response exceeds size limit")
      }
      body += decoder.decode(chunk.value, { stream: true })
    }
  }

  return (url) => request(new URL(url), false)
}

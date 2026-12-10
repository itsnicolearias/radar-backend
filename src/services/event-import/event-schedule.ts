import { Temporal } from "@js-temporal/polyfill"
import type { SourceEvent } from "../../interfaces/event-source-adapter.interface"
import type { EventSchedule, EventSession, ScheduleType } from "../../interfaces/event-schedule.interface"

export const santaFeTimezone = "America/Argentina/Cordoba"

function instant(value?: string): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/i.test(value)) return null
  try {
    const date = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value)
      ? Temporal.Instant.from(value)
      : Temporal.PlainDateTime.from(value).toZonedDateTime(santaFeTimezone, { disambiguation: "reject" }).toInstant()
    return date.toString({ smallestUnit: "millisecond" })
  } catch {
    return null
  }
}

function calendarDay(value?: string): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(value)) return null
  try {
    return Temporal.PlainDate.from(value.slice(0, 10)).toString()
  } catch {
    return null
  }
}

function session(start: string, end: string): EventSession | undefined {
  const startsAt = instant(start)
  const endsAt = instant(end)
  if (startsAt && endsAt && endsAt > startsAt) return { startsAt, endsAt }
  return undefined
}

function dailySessions(startDay: string, endDay: string, hours: NonNullable<SourceEvent["dailyHours"]>) {
  const start = Temporal.PlainDate.from(startDay)
  const last = Temporal.PlainDate.from(endDay)
  if (start.until(last).days > 366 || start.until(last).days < 0) return []
  const results: EventSession[] = []
  for (let day = start; Temporal.PlainDate.compare(day, last) <= 0; day = day.add({ days: 1 })) {
    if (hours.weekdays && !hours.weekdays.includes(day.dayOfWeek)) continue
    const confirmed = session(`${day}T${hours.start}`, `${day}T${hours.end}`)
    if (!confirmed) return []
    results.push(confirmed)
  }
  return results
}

export function normalizeSchedule(event: SourceEvent) {
  const issues: string[] = []
  const startDay = calendarDay(event.start)
  const endDay = calendarDay(event.end)
  const spansDays = Boolean(startDay && endDay && startDay !== endDay)
  let startsAt = instant(event.start)
  let endsAt = instant(event.end)
  let scheduleType: ScheduleType = "unknown"
  let sessions: EventSession[] = []
  const dailyHours = event.dailyHours ?? (spansDays && event.timing !== "continuous"
    ? reportedDailyHours(event.schedule) ?? reportedDailyHours(event.description) : undefined)
  if (event.sessions?.length) {
    sessions = event.sessions.flatMap(({ start, end }) => session(start, end) ?? [])
    if (sessions.length === event.sessions.length) scheduleType = "specific"
    else {
      sessions = []
      issues.push("invalid_sessions")
    }
  } else if (dailyHours && startDay && endDay) {
    sessions = dailySessions(startDay, endDay, dailyHours)
    if (sessions.length) scheduleType = "daily"
  } else if (event.timing === "continuous" ||
      (!spansDays && event.timing !== "separate_sessions" && event.timing !== "unconfirmed_multiday" && event.timing !== "daily")) {
    if (startsAt && endsAt && endsAt > startsAt) scheduleType = "continuous"
  }
  if (sessions.length) {
    sessions = [...new Map(sessions.map((item) => [`${item.startsAt}/${item.endsAt}`, item])).values()]
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    startsAt = sessions[0].startsAt
    endsAt = sessions.reduce((end, item) => end > item.endsAt ? end : item.endsAt, sessions[0].endsAt)
  }
  if (startsAt && endsAt && endsAt <= startsAt) {
    endsAt = null
    issues.push("end_before_start")
  }
  if (!startsAt) issues.push(event.start ? "start_time_missing_or_invalid" : "start_missing")
  if (!endsAt) issues.push(event.end ? "end_time_missing_or_invalid" : "end_missing")
  if (scheduleType === "unknown") issues.push(spansDays ? "multiday_schedule_requires_review" : "schedule_unconfirmed")
  const schedule: EventSchedule = { timezone: santaFeTimezone, startDay, endDay, sourceText: event.schedule ?? null, sessions }
  return { startsAt, endsAt, scheduleType, schedule, issues }
}

const weekdayNames = ["lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo"]

// Only expand published cadence phrases with one time range. Exceptions and split hours remain for review.
export function reportedDailyHours(text?: string): SourceEvent["dailyHours"] {
  const value = text?.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
  if (!value) return undefined
  const names = weekdayNames.join("|")
  const weekdays = value.match(new RegExp(`^\\s*(?:de )?(${names}) a (${names})\\b`))
  const everyDay = /^\s*(?:todos los dias|cada dia|diariamente)\b/.test(value)
  if (!everyDay && !weekdays) return undefined
  const rest = value.slice((weekdays?.[0] ?? value.match(/^\s*(?:todos los dias|cada dia|diariamente)/)?.[0] ?? "").length)
  const hours = rest.match(/^\s*[,;·:]?\s*(?:de\s+)?(\d{1,2})(?::(\d{2}))?\s*(?:a|[–-])\s*(\d{1,2})(?::(\d{2}))?\s*(?:h(?:s|oras?)?\.?\s*)?$/)
  if (!hours) return undefined
  const [, start, startMinute = "00", end, endMinute = "00"] = hours
  const first = weekdays ? weekdayNames.indexOf(weekdays[1]) + 1 : 1
  const last = weekdays ? weekdayNames.indexOf(weekdays[2]) + 1 : 7
  if (last < first) return undefined
  return {
    start: `${start.padStart(2, "0")}:${startMinute}`, end: `${end.padStart(2, "0")}:${endMinute}`,
    weekdays: Array.from({ length: last - first + 1 }, (_, index) => first + index),
  }
}

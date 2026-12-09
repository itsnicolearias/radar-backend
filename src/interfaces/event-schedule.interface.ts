export const scheduleTypes = ["continuous", "daily", "specific", "unknown"] as const
export type ScheduleType = typeof scheduleTypes[number]

export interface EventSession {
  startsAt: string
  endsAt: string
}

export interface EventSchedule {
  timezone: string
  startDay: string | null
  endDay: string | null
  sourceText: string | null
  sessions: EventSession[]
}

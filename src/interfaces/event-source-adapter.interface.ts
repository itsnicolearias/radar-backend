export interface SourceEvent {
  externalId: string
  originalUrl: string
  title?: string
  description?: string
  category?: string
  venue?: string
  address?: string
  organizer?: string
  price?: string
  start?: string
  end?: string
  schedule?: string
  timing?: "continuous" | "separate_sessions" | "unconfirmed_multiday"
  notes?: string[]
  status?: "scheduled" | "cancelled" | "postponed" | "rescheduled"
}

export interface EventSourceAdapter {
  readonly id: string
  list(): Promise<{ events: SourceEvent[]; warnings: string[]; rejected?: number }>
  // An absent item in a listing isn't proof of cancellation. Only inspect a known detail.
  revisit?(_event: SourceEvent): Promise<SourceEvent | "unavailable">
}

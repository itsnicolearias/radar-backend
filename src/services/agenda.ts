import { Op, type FindAttributeOptions, type FindOptions } from "sequelize"
import { Event, sequelize } from "../models"
import type { EventListQuery } from "../schemas/event.schema"
import type { EventAttributes } from "../interfaces/event.interface"

const fields = [
  "eventId",
  "eventType",
  "title",
  "description",
  "location",
  "venueName",
  "city",
  "province",
  "zone",
  "countryCode",
  "timezone",
  "latitude",
  "longitude",
  "startDate",
  "endDate",
  "scheduleType",
  "schedule",
  "isPublic",
  "maxAttendees",
  "price",
  "category",
  "sourceType",
  "sourceName",
  "sourceUrl",
  "organizerName",
  "publicationStatus",
  "imageUrl",
  "imageAuthorized",
  "lastVerifiedAt",
  "ticketUrl",
  "currency",
  "createdAt",
  "updatedAt",
]
const participants = '(SELECT count(*)::int FROM event_participants m WHERE m.event_id="Event".event_id)'
const joined = (id: string) =>
  `EXISTS(SELECT FROM event_participants m WHERE m.event_id="Event".event_id AND m.user_id=${sequelize.escape(id)})`

export function projection(userId?: string, geo?: EventListQuery["geo"], next?: string): FindOptions<EventAttributes> {
  const attributes: FindAttributeOptions = [
    ...fields,
    [
      sequelize.literal('(SELECT count(*)::int FROM event_interests i WHERE i.event_id="Event".event_id)'),
      "interestCount",
    ],
    [sequelize.literal(`CASE WHEN event_type='plan' THEN ${participants} END`), "participantCount"],
    [sequelize.literal("whatsapp_group_url IS NOT NULL"), "hasWhatsAppGroup"],
  ]
  if (userId) {
    attributes.push(
      "userId",
      "placeId",
      "geocodingProvider",
      "locationSource",
      [
        sequelize.literal(`CASE WHEN "Event".user_id=${sequelize.escape(userId)} THEN 'organizer'
        WHEN ${joined(userId)} THEN 'joined' ELSE 'none' END`),
        "myParticipation",
      ],
      [
        sequelize.literal(
          `EXISTS(SELECT FROM event_interests i WHERE i.event_id="Event".event_id AND i.user_id=${sequelize.escape(userId)})`
        ),
        "isInterested",
      ]
    )
  }
  if (geo) attributes.push([sequelize.literal(`ST_Distance(${origin(geo)},${position})`), "distance"])
  if (next) attributes.push([sequelize.literal(next), "nextSession"])
  return {
    attributes,
    include: [{ association: "Organizer", attributes: userId ? ["userId", "displayName"] : ["displayName"] }],
  }
}

export function serializeActivity(event: Event, userId?: string) {
  const data = event.get({ plain: true }) as EventAttributes & {
    distance?: number
    participantCount?: number
    myParticipation?: string
    hasWhatsAppGroup?: boolean
    Organizer?: { userId?: string; displayName: string } | null
  }
  if (event.sourceType !== "user") data.Organizer = null
  else if (!userId && data.Organizer) data.Organizer = { displayName: data.Organizer.displayName }
  if (event.eventType === "plan") {
    const spotsLeft = Math.max(0, event.maxAttendees! - data.participantCount!)
    return { ...data, spotsLeft, availability: spotsLeft ? "open" : "full" }
  }
  delete data.myParticipation
  delete data.participantCount
  delete data.hasWhatsAppGroup
  return data
}

const origin = (geo: NonNullable<EventListQuery["geo"]>) =>
  `ST_MakePoint(${sequelize.escape(geo.longitude)},${sequelize.escape(geo.latitude)})::geography`
const position = `CASE WHEN "Event".latitude BETWEEN -90 AND 90 AND "Event".longitude BETWEEN -180 AND 180
  THEN ST_MakePoint("Event".longitude,"Event".latitude)::geography END`

// Pick the first non-ended session overlapping the requested local calendar
// range. Midnight at the upper boundary is exclusive, even across DST.
function nextSession(query: EventListQuery, now: Date, radar: boolean) {
  const from = query.day ?? query.from,
    to = query.day ?? query.to
  const zone = `coalesce("Event".timezone,"Event".schedule->>'timezone','America/Argentina/Buenos_Aires')`
  const conditions = (start: string, end: string) =>
    [
      `${end}>${sequelize.escape(now)}`,
      from && `${end}>(${sequelize.escape(from)}::date::timestamp AT TIME ZONE ${zone})`,
      to && `${start}<((${sequelize.escape(to)}::date+1)::timestamp AT TIME ZONE ${zone})`,
      radar && `${start}<=${sequelize.escape(new Date(now.getTime() + 86400000))}`,
    ]
      .filter(Boolean)
      .join(" AND ")
  return `CASE WHEN schedule_type IN ('specific','daily') THEN (
    SELECT min((s->>'startsAt')::timestamptz) FROM jsonb_array_elements(schedule->'sessions') s
    WHERE ${conditions("(s->>'startsAt')::timestamptz", "(s->>'endsAt')::timestamptz")}
  ) WHEN ${conditions("start_date", "end_date")} THEN start_date END`
}

export function agendaQuery(query: EventListQuery, userId?: string, radar = false): FindOptions<EventAttributes> {
  const { geo, category, eventType, availability, city, zone, scope, all } = query
  const now = new Date(Date.now())
  const next = nextSession(query, now, radar)
  const conditions = [sequelize.literal(`(${next}) IS NOT NULL`)]
  if (radar) conditions.push(sequelize.literal("schedule_type IS DISTINCT FROM 'unknown'"))
  if (geo) conditions.push(sequelize.literal(`ST_DWithin(${origin(geo)},${position},${sequelize.escape(geo.radius)})`))
  if (scope === "joined") conditions.push(sequelize.literal(joined(userId!)))
  if (availability)
    conditions.push(
      sequelize.literal(`event_type='plan' AND ${participants} ${availability === "open" ? "<" : ">="} max_attendees`)
    )
  for (const [column, value] of [
    ["city", city],
    ["zone", zone],
  ]) {
    if (value) conditions.push(sequelize.literal(`lower("Event".${column})=lower(${sequelize.escape(value)})`))
  }
  const includePrivate = userId && (radar || (!scope && all === "true"))
  return {
    ...projection(userId, geo, next),
    where: {
      publicationStatus: "published",
      endDate: { [Op.gt]: now },
      ...(scope === "organized"
        ? { userId }
        : includePrivate
          ? { [Op.or]: [{ isPublic: true }, { userId }] }
          : { isPublic: true }),
      ...(scope === "joined" && { userId: { [Op.ne]: userId! } }),
      ...(category && { category }),
      ...(eventType && { eventType }),
      [Op.and]: conditions,
    },
    order: [
      [sequelize.col(geo ? "distance" : "nextSession"), "ASC"],
      ["eventId", "ASC"],
    ],
  }
}

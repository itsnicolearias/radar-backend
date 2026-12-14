import bcrypt from "bcrypt"
import { Event, Profile, Signal, Subscription, SubscriptionPlan, User, sequelize } from "../models"
import { RADAR_EVENT_OWNER_ID } from "../constants/account.constants"
import { addMember, setInvitation } from "../services/plan.service"
import { config } from "../config/config"

const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`
export const center = { latitude: -31.623, longitude: -60.677, radius: 10000 }
export const planId = id(1)
const time = (hours: number) => new Date(Date.now() + 3600000 * hours)

export async function phase1Fixtures(password: string) {
  if (config.env !== "test") throw new Error("Use an isolated test database")
  const passwordHash = await bcrypt.hash(password, 10)
  const free = await SubscriptionPlan.findOne({ where: { name: "Free" }, rejectOnEmpty: true })
  return sequelize.transaction(async (transaction) => {
    const accounts: User[] = []
    for (const [i, displayName] of ["Sol", "Luna", "Mar"].entries()) {
      const user = await User.create(
        {
          userId: id(101 + i),
          firstName: displayName,
          lastName: "Prueba",
          email: `${displayName.toLowerCase()}@example.test`,
          displayName,
          passwordHash,
          isVisible: true,
          isVerified: true,
          invisibleMode: false,
          onboardingCompletedAt: new Date(),
        },
        { transaction }
      )
      accounts.push(user)
      const { userId } = user
      await Profile.create({ userId, language: i === 1 ? "en" : "es" }, { transaction })
      await Subscription.create(
        { userId, planId: free.subscriptionPlanId, status: "active", startDate: time(-1), endDate: time(720) },
        { transaction }
      )
      await sequelize.query(
        `INSERT INTO radar_presence(user_id,session_id,channel,latitude,longitude)
        VALUES($1,'fixture','http',$2,$3)`,
        { bind: [userId, center.latitude + i * 0.001, center.longitude], transaction }
      )
    }
    const [sol, luna, mar] = accounts
    for (let i = 1; i <= 52; i++) {
      const recurring = i === 3
      const official = i === 2
      const angle = (i * Math.PI * 2) / 25
      const event = await Event.create(
        {
          eventId: id(i),
          userId: official ? RADAR_EVENT_OWNER_ID : sol.userId,
          title:
            i === 1
              ? "Mates en la Costanera"
              : official
                ? "Feria municipal de prueba"
                : recurring
                  ? "Taller recurrente"
                  : `Actividad sintética ${i}`,
          eventType: i === 1 ? "plan" : "event",
          maxAttendees: i === 1 ? 2 : null,
          category: "music",
          startDate: time(i <= 25 ? 1 : 48),
          endDate: time(recurring ? 75 : i <= 25 ? 4 : 52),
          timezone: "America/Argentina/Cordoba",
          zone: "Costanera",
          locationSource: "manual",
          province: "Santa Fe",
          countryCode: "AR",
          location: "Paseo público",
          city: "Santa Fe",
          latitude: center.latitude + 0.001 * i * Math.cos(angle),
          longitude: center.longitude + 0.001 * i * Math.sin(angle),
          isPublic: i !== 51,
          publicationStatus: i === 52 ? "cancelled" : "published",
          ...(official && {
            sourceType: "official",
            sourceName: "Agenda de prueba",
            sourceUrl: "https://example.test/feria",
            externalId: "demo",
            lastVerifiedAt: new Date(),
          }),
          ...(recurring && {
            scheduleType: "specific",
            schedule: {
              timezone: "America/Argentina/Cordoba",
              startDay: null,
              endDay: null,
              sourceText: null,
              sessions: [1, 73].map((h) => ({ startsAt: time(h).toISOString(), endsAt: time(h + 2).toISOString() })),
            },
          }),
        },
        { transaction }
      )
      if (i === 1) {
        await addMember(event.eventId, sol.userId, transaction)
        await setInvitation(event.eventId, "https://chat.whatsapp.com/SyntheticRadarDemo0001", transaction)
      }
    }
    await Signal.create({ senderId: luna.userId, note: "Señal de prueba" }, { transaction })
    await Signal.create({ senderId: mar.userId, note: "Señal vencida", createdAt: time(-25) }, { transaction })
    return accounts
  })
}

if (require.main === module) {
  const password = process.env.RADAR_FIXTURE_PASSWORD
  if (
    config.env !== "test" ||
    !password ||
    password.length < 12 ||
    !["localhost", "127.0.0.1"].includes(new URL(config.dbTestUrl).hostname)
  )
    throw new Error("Requires NODE_ENV=test, local DATABASE_TEST_URL and RADAR_FIXTURE_PASSWORD (12+ chars)")
  phase1Fixtures(password)
    .then(() => process.stdout.write("50 public activities ready\n"))
    .catch(() => {
      process.stderr.write("Check migrations, seed and empty fixture IDs\n")
      process.exitCode = 1
    })
    .finally(() => sequelize.close())
}

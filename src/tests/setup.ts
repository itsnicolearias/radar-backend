import { randomUUID } from "node:crypto"
import type { Client } from "pg"
import type { Model, ModelStatic } from "sequelize"
import { sequelize, SubscriptionPlan } from "../models"
import agenda from "../migrations/20261214110000-agenda"
import discovery from "../migrations/20261210120000-add-radar-discovery-preferences"
import views from "../migrations/20261210121000-count-signal-views"
import persistentRadar from "../migrations/20261218120000-persistent-radar"
import accounts from "../migrations/20261214111000-account-presence"

const schema = `integration_${randomUUID().replace(/-/g, "")}`

export const beforeAll = async () => {
  sequelize.addHook("afterConnect", async (client: Client) => {
    await client.query(`SET search_path TO "${schema}", public`)
  })
  await sequelize.query(`CREATE SCHEMA "${schema}"`)
  const models = sequelize.modelManager.getModelsTopoSortedByForeignKey()
  if (!models) throw new Error("Circular test schema")
  for (const model of models.reverse() as ModelStatic<Model>[]) await model.schema(schema).sync()
  await sequelize.query("ALTER TABLE users DROP COLUMN session_version,DROP COLUMN onboarding_completed_at")
  await sequelize.query("ALTER TABLE events DROP COLUMN event_type,DROP COLUMN zone")
  await sequelize.query("ALTER TABLE users DROP COLUMN username, DROP COLUMN radar_invite_pending")
  await sequelize.query("ALTER TABLE signals DROP COLUMN view_count")
  await discovery.up(sequelize.getQueryInterface())
  await views.up(sequelize.getQueryInterface())
  await agenda.up(sequelize.getQueryInterface())
  await accounts.up(sequelize.getQueryInterface())
  await persistentRadar.up(sequelize.getQueryInterface())
  await SubscriptionPlan.create({
    name: "Free",
    price: 0,
    isActive: true,
    features: { signalLimit: 1, filterRangeKm: 10, canCreateEvents: true },
  })
}

export const afterAll = async () => {
  try {
    await sequelize.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`)
  } finally {
    await sequelize.close()
  }
}

export const afterEach = async () => {
  await sequelize.query(`TRUNCATE "${schema}".users CASCADE`)
}

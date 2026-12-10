import Boom from "@hapi/boom"
import { QueryTypes } from "sequelize"
import { config } from "../../config/config"
import sequelize from "../../config/sequelize"

// Reserve before the call, including failures where the provider may have billed us.
// The database serializes reservations across every backend process and deployment replica.
export async function reserveGeoapifyCredit() {
  let accepted: unknown[]
  try {
    accepted = await sequelize.query(
      `
      INSERT INTO geocoding_usage (provider, usage_day, daily_credits, usage_second, second_requests)
      VALUES ('geoapify', (statement_timestamp() AT TIME ZONE 'UTC')::date, 1,
        floor(extract(epoch FROM statement_timestamp()))::bigint, 1)
      ON CONFLICT (provider) DO UPDATE SET
        usage_day = greatest(geocoding_usage.usage_day, excluded.usage_day),
        usage_second = greatest(geocoding_usage.usage_second, excluded.usage_second),
        daily_credits = CASE WHEN geocoding_usage.usage_day < excluded.usage_day THEN 1
          ELSE geocoding_usage.daily_credits + 1 END,
        second_requests = CASE WHEN geocoding_usage.usage_second < excluded.usage_second THEN 1
          ELSE geocoding_usage.second_requests + 1 END
      WHERE (geocoding_usage.usage_day < excluded.usage_day OR geocoding_usage.daily_credits < $dailyLimit)
        AND (geocoding_usage.usage_second < excluded.usage_second OR geocoding_usage.second_requests < $rate)
      RETURNING provider
    `,
      {
        type: QueryTypes.SELECT,
        bind: { dailyLimit: config.geocodingDailyLimit, rate: config.geocodingRequestsPerSecond },
      }
    )
  } catch {
    throw Boom.serverUnavailable("Geocoding quota is temporarily unavailable", { geocoding: { provider: "geoapify", reason: "quota_unavailable" } })
  }
  if (accepted.length === 0) throw Boom.tooManyRequests("Geocoding request limit reached", { geocoding: { provider: "geoapify", reason: "credit_or_rate_limit" } })
}

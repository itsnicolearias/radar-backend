import { Op, type Transaction } from "sequelize";
import { Subscription, SubscriptionPlan } from "../models";
import { forbidden } from "../utils/errors";

const FREE_RADIUS_METERS = 10_000;

export async function getMaxSearchRadius(userId?: string, transaction?: Transaction) {
  let maxRadius = FREE_RADIUS_METERS;
  if (userId) {
    const now = new Date();
    const subscription = await Subscription.findOne({
      transaction,
      where: {
        userId,
        status: "active",
        startDate: { [Op.lte]: now },
        endDate: { [Op.gt]: now },
      },
      include: [{
        model: SubscriptionPlan,
        as: "Plan",
        attributes: ["features"],
        where: { isActive: true },
      }],
      order: [["startDate", "DESC"], ["subscriptionId", "ASC"]],
    });

    const rangeKm: unknown = subscription?.Plan.features?.filterRangeKm;
    if (typeof rangeKm === "number" && Number.isFinite(rangeKm) && rangeKm >= 0) {
      maxRadius = rangeKm * 1000;
    }
  }

  return maxRadius;
}

export async function assertSearchRadius(radius: number, userId?: string) {
  const maxRadius = await getMaxSearchRadius(userId);
  if (radius > maxRadius) {
    throw forbidden(`Search radius exceeds the plan limit of ${maxRadius} meters`);
  }
}

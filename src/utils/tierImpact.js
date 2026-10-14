import prisma from "./db.js";
import { getUsdToUgxRate, convertAmount } from "./currency.js";

// Payments made before payments carried a tierId are matched to their tier by title
const paymentBelongsTo = (payment, tier) =>
  payment.tierId ? payment.tierId === tier.id : payment.tierTitle === tier.title;

// Funded vs delivered units for each tier. Settled money (in USD) ÷ cost per unit = units funded;
// deliveries recorded since tracking began are compared against that to give the backlog.
export const withTierImpact = async (tiers) => {
  if (tiers.length === 0) return [];
  const rate = await getUsdToUgxRate();
  const [payments, deliveries] = await Promise.all([
    prisma.payment.findMany({
      where: { status: "SUCCESS" },
      select: { tierId: true, tierTitle: true, amount: true, currency: true, donorEmail: true },
    }),
    prisma.tierDelivery.groupBy({
      by: ["tierId"],
      where: { tierId: { in: tiers.map((t) => t.id) } },
      _sum: { quantity: true },
      _count: true,
    }),
  ]);

  return tiers.map((tier) => {
    const own = payments.filter((p) => paymentBelongsTo(p, tier));
    const receivedUsd = own.reduce((sum, p) => sum + convertAmount(p.amount, p.currency, "USD", rate), 0);
    const unitCost = tier.unitCost || tier.amount;
    const fundedUnits = unitCost > 0 ? receivedUsd / unitCost : 0;
    const delivery = deliveries.find((d) => d.tierId === tier.id);
    const deliveredUnits = delivery?._sum.quantity || 0;

    return {
      ...tier,
      impact: {
        unitName: tier.unitName || null,
        unitCost,
        receivedUsd,
        donationCount: own.length,
        fundedUnits,
        deliveredUnits,                              // recorded since tracking began
        totalDelivered: tier.openingUnits + deliveredUnits,
        awaitingUnits: Math.floor(fundedUnits) - deliveredUnits, // negative = delivered ahead of funding
        deliveryCount: delivery?._count || 0,
      },
    };
  });
};

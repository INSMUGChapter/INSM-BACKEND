import prisma from "./db.js";
import { getUsdToUgxRate, convertAmount } from "./currency.js";

// Seed-a-Cooperative money is only what was given to one of the tiers: linked by tierId,
// or (payments made before that link existed) by the tier's title
export const seedPaymentFilter = async () => {
  const tiers = await prisma.investmentTier.findMany({ select: { id: true, title: true } });
  const ids = new Set(tiers.map((t) => t.id));
  const titles = new Set(tiers.map((t) => t.title));
  return {
    // Prisma where-clause for queries
    where: { OR: [{ tierId: { in: [...ids] } }, { tierTitle: { in: [...titles] } }] },
    // Same rule for payments already loaded
    matches: (p) => !p.projectId && (p.tierId ? ids.has(p.tierId) : titles.has(p.tierTitle)),
  };
};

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

export const DEFAULT_TIER_KEY = "defaultDonationTierId";

// Tier that general "Empower A Mother Today" gifts go to: the one an admin picked, else
// The First Threads, else the lowest-priced tier. null only when there are no tiers at all.
export const resolveDefaultTier = async () => {
  const [tiers, setting] = await Promise.all([
    prisma.investmentTier.findMany({ orderBy: { amount: "asc" } }),
    prisma.systemMetric.findUnique({ where: { key: DEFAULT_TIER_KEY } }),
  ]);
  const configured = tiers.find((t) => t.id === setting?.value) || null;
  const firstThreads = tiers.find((t) => /first\s+threads?/i.test(t.title)) || null;
  const tier = configured || firstThreads || tiers[0] || null;
  return {
    tier,
    configuredTierId: configured?.id || null,
    source: configured ? "admin" : firstThreads ? "first-threads" : tier ? "lowest" : "none",
  };
};

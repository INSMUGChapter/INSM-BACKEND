import prisma from "../../../utils/db.js";
import { getUsdToUgxRate, convertAmount } from "../../../utils/currency.js";
import { withTotals } from "./projectController.js";
import { withTierImpact } from "../../../utils/tierImpact.js";

export const getDashboardStats = async (req, res) => {
  try {
    // In a real app, these would be calculated from real data
    // For now, we return some mock/calculated values from the DB
    const activePartners = await prisma.user.count({
      where: { role: "PARTNER" },
    });

    const totalPayments = await prisma.payment.aggregate({
      where: { status: "SUCCESS" },
      _sum: { amount: true },
    });

    res.json({
      stats: [
        {
          label: "Active Partners",
          value: activePartners.toString(),
          icon: "heroicons:users",
          color: "text-brand-lilac",
        },
        {
          label: "Total Donations",
          value: `UGX ${(totalPayments._sum.amount || 0).toLocaleString()}`,
          icon: "heroicons:currency-dollar",
          color: "text-brand-lilac-300",
        },
        // More stats can be added here
      ],
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Everything the executive home page shows, in one request
export const getExecutiveSummary = async (req, res) => {
  try {
    const rate = await getUsdToUgxRate();
    const toUsd = (amount, currency) => convertAmount(amount, currency, "USD", rate);

    const [settled, pendingCount, recentPayments, projects, tiers, impactEntries, deliveries, pendingLeads, recentLeads] = await Promise.all([
      prisma.payment.findMany({ where: { status: "SUCCESS" }, select: { amount: true, currency: true } }),
      prisma.payment.count({ where: { status: "PENDING" } }),
      prisma.payment.findMany({
        where: { status: { in: ["SUCCESS", "PENDING"] } },
        orderBy: { createdAt: "desc" },
        take: 6,
        select: {
          id: true, amount: true, currency: true, status: true, tierTitle: true, isManual: true, projectId: true,
          donorFirstName: true, donorLastName: true, createdAt: true,
        },
      }),
      prisma.project.findMany(),
      prisma.investmentTier.findMany({ orderBy: { amount: "asc" } }),
      prisma.impactEntry.findMany({
        orderBy: { date: "desc" },
        take: 5,
        include: { project: { select: { id: true, title: true, currency: true } } },
      }),
      prisma.tierDelivery.findMany({
        orderBy: { date: "desc" },
        take: 5,
        include: { tier: { select: { id: true, title: true, unitName: true } } },
      }),
      prisma.application.count({ where: { status: "PENDING" } }),
      prisma.application.findMany({
        orderBy: { submissionDate: "desc" },
        take: 5,
        select: { id: true, applicantName: true, role: true, region: true, parish: true, status: true, submissionDate: true },
      }),
    ]);

    // Projects
    const projectFigures = await withTotals(projects);

    // Money in: settled payments plus project opening balances (funds raised before tracking began),
    // so it compares like-for-like with capital deployed, which includes opening figures too
    const paymentsUsd = settled.reduce((sum, p) => sum + toUsd(p.amount, p.currency), 0);
    const openingUsd = projectFigures.reduce((sum, p) => sum + toUsd(p.openingBalance, p.currency), 0);
    const receivedUsd = paymentsUsd + openingUsd;
    const deployedUsd = projectFigures.reduce((sum, p) => sum + toUsd(p.impact.capitalDeployed, p.currency), 0);
    const needingFunding = projectFigures
      .filter((p) => p.isPublished && p.status === "UPCOMING")
      .sort((a, b) => (a.progress ?? 0) - (b.progress ?? 0))
      .slice(0, 4)
      .map(({ id, title, coverImage, currency, raised, goalAmount, progress, donorCount }) => (
        { id, title, coverImage, currency, raised, goalAmount, progress, donorCount }
      ));

    // Seed-a-Cooperative units (passbooks, parishes, ...)
    const tierFigures = (await withTierImpact(tiers))
      .filter((t) => t.unitName)
      .map(({ id, title, impact }) => ({ id, title, ...impact }));
    const findUnit = (pattern) => tierFigures.find((t) => pattern.test(t.unitName)) || null;

    // Latest impact across projects and tiers
    const recentImpact = [
      ...impactEntries.map((e) => ({
        id: e.id, kind: "project", date: e.date, title: e.title, source: e.project?.title, link: `/executive/projects/${e.projectId}`,
        detail: [
          e.mothersSupported && `+${e.mothersSupported} mothers`,
          e.saccosFunded && `+${e.saccosFunded} SACCOs`,
          e.capitalDeployed && `${e.currency === "USD" ? "$" : `${e.currency} `}${Math.round(e.capitalDeployed).toLocaleString()} deployed`,
        ].filter(Boolean).join(" · "),
      })),
      ...deliveries.map((d) => ({
        id: d.id, kind: "seed", date: d.date, source: d.tier?.title, link: `/executive/capital/seed-a-cooperative/tiers/${d.tierId}`,
        title: `${d.quantity} ${d.tier?.unitName || "unit"}${d.quantity === 1 ? "" : "s"} delivered${d.parish ? ` in ${d.parish}` : ""}`,
        detail: d.note || "",
      })),
    ].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 5);

    res.json({
      usdToUgxRate: rate,
      capital: { receivedUsd, receivedUgx: receivedUsd * rate, openingUsd, deployedUsd, deployedUgx: deployedUsd * rate, pendingCount },
      projects: {
        total: projectFigures.length,
        upcoming: projectFigures.filter((p) => p.status === "UPCOMING").length,
        fullyFunded: projectFigures.filter((p) => p.status === "FULLY_FUNDED").length,
        completed: projectFigures.filter((p) => p.status === "COMPLETED").length,
        mothersSupported: projectFigures.reduce((sum, p) => sum + p.impact.mothersSupported, 0),
        needingFunding,
      },
      seed: {
        passbooks: findUnit(/passbook/i),
        parishes: findUnit(/parish/i),
        tiers: tierFigures,
      },
      recentPayments,
      recentImpact,
      leads: { pendingCount: pendingLeads, recent: recentLeads },
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

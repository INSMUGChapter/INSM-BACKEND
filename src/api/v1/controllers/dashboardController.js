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

    const [settled, pendingCount, recentPayments, projects, tiers, impactEntries, deliveries, pendingLeads, pendingFieldReports, recentLeads] = await Promise.all([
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
      prisma.fieldReport.count({ where: { status: "PENDING" } }),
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
      pendingFieldReports,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ── Header bell: what needs attention, plus recent activity ──

const ACTIVITY_WINDOW_DAYS = 14;
const notSet = (field) => ({ OR: [{ [field]: null }, { [field]: { isSet: false } }] });
const money = (amount, currency) => `${currency === "USD" ? "$" : `${currency} `}${Math.round(amount).toLocaleString()}`;

export const getNotifications = async (req, res) => {
  try {
    const since = new Date(Date.now() - ACTIVITY_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    const [me, pendingLeads, pendingReports, unassignedSupport, processingPayments, applications, payments, reports, requests] = await Promise.all([
      prisma.user.findUnique({ where: { id: req.user.id }, select: { notificationsSeenAt: true } }),
      prisma.application.count({ where: { status: "PENDING" } }),
      prisma.fieldReport.count({ where: { status: "PENDING" } }),
      prisma.supportRequest.count({ where: { AND: [{ status: "OPEN" }, notSet("mentorId")] } }),
      prisma.payment.count({ where: { status: "PENDING" } }),
      prisma.application.findMany({
        where: { submissionDate: { gte: since } },
        orderBy: { submissionDate: "desc" }, take: 15,
        select: { id: true, applicantName: true, role: true, submissionDate: true },
      }),
      prisma.payment.findMany({
        where: { status: "SUCCESS", updatedAt: { gte: since } },
        orderBy: { updatedAt: "desc" }, take: 15,
        select: {
          id: true, amount: true, currency: true, tierTitle: true, donorFirstName: true, donorLastName: true, isManual: true, updatedAt: true,
          projectId: true, programId: true, tierId: true,
        },
      }),
      prisma.fieldReport.findMany({
        where: { createdAt: { gte: since } },
        orderBy: { createdAt: "desc" }, take: 15,
        include: { equipper: { select: { applicantName: true } }, tier: { select: { unitName: true } } },
      }),
      prisma.supportRequest.findMany({
        where: { createdAt: { gte: since } },
        orderBy: { createdAt: "desc" }, take: 15,
        include: { equipper: { select: { applicantName: true } } },
      }),
    ]);

    const activity = [
      ...applications.map((a) => ({
        id: `app-${a.id}`, kind: "application", at: a.submissionDate, link: "/executive/leads",
        title: `New application: ${a.applicantName}`,
        detail: a.role === "TECHNICAL_MENTOR" ? "Technical Mentor" : "Community Equipper",
      })),
      ...payments.map((p) => ({
        id: `pay-${p.id}`, kind: "payment", at: p.updatedAt,
        // Open where the money belongs: the project, programme, or Seed-a-Cooperative
        link: p.projectId ? `/executive/projects/${p.projectId}`
          : p.programId ? `/executive/capital/programs/${p.programId}`
          : p.tierId ? "/executive/capital/seed-a-cooperative"
          : "/executive/capital/programs/general",
        title: `${money(p.amount, p.currency)} ${p.isManual ? "recorded" : "received"}`,
        detail: [`${p.donorFirstName || ""} ${p.donorLastName || ""}`.trim() || "Anonymous", p.tierTitle].filter(Boolean).join(" · "),
      })),
      ...reports.map((r) => ({
        id: `rep-${r.id}`, kind: "report", at: r.createdAt, link: "/executive/network",
        title: `${r.equipper?.applicantName || "An equipper"} reported ${r.quantity} ${r.tier?.unitName || "unit"}${r.quantity === 1 ? "" : "s"}`,
        detail: r.status === "PENDING" ? "Waiting for review" : r.status === "APPROVED" ? "Approved" : "Returned",
      })),
      ...requests.map((r) => ({
        id: `sup-${r.id}`, kind: "support", at: r.createdAt, link: "/executive/network",
        title: `Mentor request: ${r.subject}`,
        detail: `From ${r.equipper?.applicantName || "an equipper"}`,
      })),
    ]
      .sort((a, b) => new Date(b.at) - new Date(a.at))
      .slice(0, 25);

    const seenAt = me?.notificationsSeenAt ? new Date(me.notificationsSeenAt) : null;
    const withRead = activity.map((item) => ({ ...item, unread: !seenAt || new Date(item.at) > seenAt }));
    const attention = { pendingLeads, pendingReports, unassignedSupport, processingPayments };

    res.json({
      attention,
      attentionCount: pendingLeads + pendingReports + unassignedSupport,
      activity: withRead,
      unreadCount: withRead.filter((i) => i.unread).length,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const markNotificationsSeen = async (req, res) => {
  try {
    await prisma.user.update({ where: { id: req.user.id }, data: { notificationsSeenAt: new Date() } });
    res.json({ message: "Marked as read" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ── Help panel: one-off setup steps, ticked automatically ──

export const getSetupChecklist = async (req, res) => {
  try {
    const [programs, passbookTier, parishTier, rate, approvedMembers, partnerLogins, projects] = await Promise.all([
      prisma.program.count(),
      prisma.investmentTier.findFirst({ where: { unitName: { contains: "passbook", mode: "insensitive" } } }),
      prisma.investmentTier.findFirst({ where: { unitName: { contains: "parish", mode: "insensitive" } } }),
      prisma.systemMetric.findUnique({ where: { key: "usdToUgxRate" } }),
      prisma.application.count({ where: { status: "APPROVED" } }),
      prisma.user.count({ where: { role: { in: ["EQUIPPER", "MENTOR"] } } }),
      withTotals(await prisma.project.findMany()),
    ]);
    const overspent = projects.filter((p) => p.impact.balance < -0.01);

    res.json([
      { key: "program", done: programs > 0, title: "Create The 1k Club programme", hint: "Run: node --env-file=.env prisma/seedPrograms.js (in server/), or add it in Capital Investment → Programs.", link: "/executive/capital/programs" },
      { key: "passbook", done: !!passbookTier, title: 'Set the "passbook" unit on The First Threads', hint: "Seed-a-Cooperative → Manage tiers → Edit → Impact Tracking.", link: "/executive/capital/seed-a-cooperative/tiers" },
      { key: "parish", done: !!parishTier, title: 'Set the "parish" unit on The Parish Seed', hint: "Seed-a-Cooperative → Manage tiers → Edit → Impact Tracking.", link: "/executive/capital/seed-a-cooperative/tiers" },
      { key: "rate", done: !!rate, title: "Confirm the USD → UGX exchange rate", hint: "Settings → Finance. Until saved, 3,700 is used.", link: "/executive/settings" },
      { key: "invite", done: partnerLogins > 0, title: "Invite equippers to the Partner Terminal", hint: `${approvedMembers} approved member${approvedMembers === 1 ? "" : "s"}, ${partnerLogins} with a login. Equippers Network → open a member → Invite.`, link: "/executive/network" },
      { key: "balances", done: overspent.length === 0, title: "Fix projects with more deployed than raised", hint: overspent.length ? `${overspent.map((p) => p.title).join(", ")}: correct the opening figures.` : "All project balances are positive.", link: "/executive/projects" },
    ]);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ── Help panel: who to contact for technical help ──

const HELP_CONTACT_KEY = "helpContact";

export const getHelpContact = async (req, res) => {
  try {
    const metric = await prisma.systemMetric.findUnique({ where: { key: HELP_CONTACT_KEY } });
    res.json(metric ? JSON.parse(metric.value) : { name: "", email: "", whatsapp: "" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const setHelpContact = async (req, res) => {
  try {
    const contact = {
      name: String(req.body.name || "").trim(),
      email: String(req.body.email || "").trim(),
      whatsapp: String(req.body.whatsapp || "").trim(),
    };
    await prisma.systemMetric.upsert({
      where: { key: HELP_CONTACT_KEY },
      update: { value: JSON.stringify(contact) },
      create: { key: HELP_CONTACT_KEY, value: JSON.stringify(contact) },
    });
    res.json(contact);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

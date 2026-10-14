import prisma from "../../../utils/db.js";
import { withLocation } from "./networkController.js";
import { cleanupUnusedPhotos } from "./photoController.js";
import { photoIdsIn } from "../../../utils/photoUsage.js";

// Everything here runs behind protect + partnerOnly: req.member is the caller's network record
// (Community Equipper or Technical Mentor) and every query is scoped to it.

export const DOMAINS = ["LAW", "FINANCE", "HEALTH", "MISC"];
const NEEDS = ["Health", "Legal", "Finance", "Training", "Capital", "Housing", "Education", "Other"];
const isEquipper = (req) => req.member.role === "COMMUNITY_EQUIPPER";

// Matches a field that is null OR was never set (MongoDB treats those differently)
const notSet = (field) => ({ OR: [{ [field]: null }, { [field]: { isSet: false } }] });

const requireEquipper = (req, res) => {
  if (isEquipper(req)) return true;
  res.status(403).json({ message: "Only Community Equippers can do this" });
  return false;
};

const audienceFor = (req) => ["ALL", isEquipper(req) ? "EQUIPPERS" : "MENTORS"];

// ── Profile & home ──

export const getPartnerMe = async (req, res) => {
  const { id, name, email, role, mustChangePassword, lastLoginAt } = req.account;
  res.json({ account: { id, name, email, role, mustChangePassword, lastLoginAt }, member: withLocation(req.member) });
};

export const getPartnerDashboard = async (req, res) => {
  try {
    const memberId = req.member.id;
    const [announcements, tasks] = await Promise.all([
      prisma.announcement.findMany({
        where: { audience: { in: audienceFor(req) } },
        orderBy: [{ isPinned: "desc" }, { createdAt: "desc" }],
        take: 3,
      }),
      prisma.memberNote.findMany({
        where: { applicationId: memberId, kind: "assignment", done: false },
        orderBy: { date: "desc" },
        take: 5,
      }),
    ]);

    if (isEquipper(req)) {
      const [mothersCount, awaitingPassbook, deliveries, pendingReports, openRequests, recentMothers] = await Promise.all([
        prisma.mother.count({ where: { equipperId: memberId, status: "ACTIVE" } }),
        prisma.mother.count({ where: { equipperId: memberId, status: "ACTIVE", ...notSet("passbookIssuedAt") } }),
        prisma.tierDelivery.findMany({ where: { facilitatorId: memberId }, select: { quantity: true, tier: { select: { unitName: true } } } }),
        prisma.fieldReport.count({ where: { equipperId: memberId, status: "PENDING" } }),
        prisma.supportRequest.count({ where: { equipperId: memberId, status: { not: "RESOLVED" } } }),
        prisma.mother.findMany({ where: { equipperId: memberId }, orderBy: { createdAt: "desc" }, take: 5, select: { id: true, fullName: true, village: true, passbookIssuedAt: true, createdAt: true } }),
      ]);
      const passbooksIssued = deliveries.filter((d) => /passbook/i.test(d.tier?.unitName || "")).reduce((sum, d) => sum + d.quantity, 0);
      return res.json({
        role: "EQUIPPER",
        stats: { mothersCount, passbooksIssued, awaitingPassbook, pendingReports, openRequests, openTasks: tasks.length },
        announcements, tasks, recentMothers,
      });
    }

    const [openInDomain, mine, resolved] = await Promise.all([
      prisma.supportRequest.count({ where: { status: "OPEN", domain: req.member.domain, ...notSet("mentorId") } }),
      prisma.supportRequest.count({ where: { mentorId: memberId, status: "IN_PROGRESS" } }),
      prisma.supportRequest.count({ where: { mentorId: memberId, status: "RESOLVED" } }),
    ]);
    res.json({
      role: "MENTOR",
      stats: { openInDomain, mine, resolved, openTasks: tasks.length },
      announcements, tasks,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ── Mothers register (equippers) ──

const pickMotherData = (body) => {
  const data = {};
  for (const field of [
    "fullName", "phone", "nationalId", "maritalStatus", "village", "parish", "subCounty", "district",
    "childrenAges", "educationLevel", "occupation", "monthlyIncome", "cooperativeGroup", "passbookNumber", "notes",
  ]) {
    if (body[field] !== undefined) data[field] = String(body[field] || "").trim() || null;
  }
  if (body.region !== undefined) data.region = String(body.region || "").toUpperCase() || null;
  if (body.numberOfChildren !== undefined) data.numberOfChildren = Math.max(parseInt(body.numberOfChildren) || 0, 0);
  if (body.dateOfBirth !== undefined) data.dateOfBirth = body.dateOfBirth ? new Date(body.dateOfBirth) : null;
  if (body.needs !== undefined) data.needs = (Array.isArray(body.needs) ? body.needs : []).filter((n) => NEEDS.includes(n));
  if (body.status !== undefined) data.status = body.status === "INACTIVE" ? "INACTIVE" : "ACTIVE";
  if (body.consent !== undefined) data.consent = !!body.consent;
  return data;
};

const findOwnMother = (req, id) =>
  /^[0-9a-fA-F]{24}$/.test(id) ? prisma.mother.findFirst({ where: { id, equipperId: req.member.id } }) : null;

export const listMothers = async (req, res) => {
  try {
    if (!requireEquipper(req, res)) return;
    const q = String(req.query.q || "").trim();
    const where = {
      equipperId: req.member.id,
      ...(req.query.status ? { status: req.query.status } : {}),
      AND: [
        ...(req.query.passbook === "waiting" ? [{ status: "ACTIVE" }, notSet("passbookIssuedAt")] : []),
        ...(q ? [{ OR: ["fullName", "phone", "village", "nationalId", "passbookNumber"].map((f) => ({ [f]: { contains: q, mode: "insensitive" } })) }] : []),
      ],
    };
    res.json(await prisma.mother.findMany({ where, orderBy: { fullName: "asc" } }));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const getMother = async (req, res) => {
  try {
    if (!requireEquipper(req, res)) return;
    const mother = await findOwnMother(req, req.params.id);
    if (!mother) return res.status(404).json({ message: "Not found" });
    const supportRequests = await prisma.supportRequest.findMany({
      where: { motherId: mother.id },
      orderBy: { createdAt: "desc" },
      include: { mentor: { select: { applicantName: true } } },
    });
    res.json({ ...mother, supportRequests });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const createMother = async (req, res) => {
  try {
    if (!requireEquipper(req, res)) return;
    const data = pickMotherData(req.body);
    if (!data.fullName) return res.status(400).json({ message: "Full name is required" });
    if (!data.consent) return res.status(400).json({ message: "She must agree to her details being recorded (consent)" });

    // Default to the equipper's own parish
    const home = withLocation(req.member);
    const mother = await prisma.mother.create({
      data: {
        parish: home.parish, subCounty: home.subCounty, district: home.district, region: home.region,
        ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null && v !== undefined)),
        consentDate: new Date(),
        equipperId: req.member.id,
        registeredBy: req.account.id,
      },
    });
    res.status(201).json(mother);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const updateMother = async (req, res) => {
  try {
    if (!requireEquipper(req, res)) return;
    const existing = await findOwnMother(req, req.params.id);
    if (!existing) return res.status(404).json({ message: "Not found" });
    const data = pickMotherData(req.body);
    if (data.fullName === null) delete data.fullName;
    if (data.consent && !existing.consent) data.consentDate = new Date();
    res.json(await prisma.mother.update({ where: { id: existing.id }, data }));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ── Handout reports (equippers) ──

export const listTrackedTiers = async (req, res) => {
  try {
    const tiers = await prisma.investmentTier.findMany({
      where: { unitName: { not: null } },
      orderBy: { amount: "asc" },
      select: { id: true, title: true, unitName: true },
    });
    res.json(tiers.filter((t) => t.unitName));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const listReports = async (req, res) => {
  try {
    if (!requireEquipper(req, res)) return;
    const reports = await prisma.fieldReport.findMany({
      where: { equipperId: req.member.id },
      orderBy: { createdAt: "desc" },
      include: { tier: { select: { title: true, unitName: true } } },
    });
    res.json(reports);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const createReport = async (req, res) => {
  try {
    if (!requireEquipper(req, res)) return;
    const { tierId, date, note, photo } = req.body;
    const tier = /^[0-9a-fA-F]{24}$/.test(tierId || "") ? await prisma.investmentTier.findUnique({ where: { id: tierId } }) : null;
    if (!tier?.unitName) return res.status(400).json({ message: "Choose what was handed out" });

    const requested = Array.isArray(req.body.motherIds) ? req.body.motherIds.filter((id) => /^[0-9a-fA-F]{24}$/.test(id)) : [];
    const mothers = requested.length
      ? await prisma.mother.findMany({ where: { id: { in: requested }, equipperId: req.member.id }, select: { id: true } })
      : [];
    const quantity = parseInt(req.body.quantity) || mothers.length;
    if (!(quantity > 0)) return res.status(400).json({ message: "Enter how many were handed out, or select the mothers" });

    const report = await prisma.fieldReport.create({
      data: {
        equipperId: req.member.id,
        submittedBy: req.account.id,
        tierId: tier.id,
        date: date ? new Date(date) : new Date(),
        quantity,
        motherIds: mothers.map((m) => m.id),
        parish: String(req.body.parish || withLocation(req.member).parish || "").trim() || null,
        note: String(note || "").trim() || null,
        photo: photo || null,
      },
    });
    req.app.get("io")?.emit("field_report_submitted", { id: report.id });
    res.status(201).json(report);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const deleteReport = async (req, res) => {
  try {
    if (!requireEquipper(req, res)) return;
    const report = await prisma.fieldReport.findFirst({ where: { id: req.params.id, equipperId: req.member.id } });
    if (!report) return res.status(404).json({ message: "Not found" });
    if (report.status !== "PENDING") return res.status(400).json({ message: "Only reports still waiting for review can be withdrawn" });
    await prisma.fieldReport.delete({ where: { id: report.id } });
    await cleanupUnusedPhotos(photoIdsIn(report.photo));
    res.json({ message: "Report withdrawn" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ── Tasks from HQ (assignment notes in the member's activity log) ──

export const listTasks = async (req, res) => {
  try {
    const tasks = await prisma.memberNote.findMany({
      where: { applicationId: req.member.id, kind: "assignment" },
      orderBy: [{ done: "asc" }, { date: "desc" }],
    });
    res.json(tasks);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const updateTask = async (req, res) => {
  try {
    const task = await prisma.memberNote.findFirst({ where: { id: req.params.id, applicationId: req.member.id, kind: "assignment" } });
    if (!task) return res.status(404).json({ message: "Not found" });
    const done = !!req.body.done;
    res.json(await prisma.memberNote.update({ where: { id: task.id }, data: { done, doneAt: done ? new Date() : null } }));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ── Mentor support requests ──

const REQUEST_INCLUDE = {
  mother: { select: { id: true, fullName: true, phone: true, village: true, numberOfChildren: true, needs: true } },
  equipper: { select: { id: true, applicantName: true, phoneNumber: true, parish: true, district: true } },
  mentor: { select: { id: true, applicantName: true, phoneNumber: true, email: true, domain: true } },
};

export const listSupport = async (req, res) => {
  try {
    const where = isEquipper(req)
      ? { equipperId: req.member.id }
      // Mentors see open requests in their field, plus everything they've taken on
      : { OR: [{ mentorId: req.member.id }, { AND: [{ status: "OPEN", domain: req.member.domain }, notSet("mentorId")] }] };
    res.json(await prisma.supportRequest.findMany({ where, orderBy: { createdAt: "desc" }, include: REQUEST_INCLUDE }));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const createSupport = async (req, res) => {
  try {
    if (!requireEquipper(req, res)) return;
    const subject = String(req.body.subject || "").trim();
    const domain = DOMAINS.includes(req.body.domain) ? req.body.domain : null;
    if (!subject || !domain) return res.status(400).json({ message: "Choose the kind of help and describe the request" });
    const mother = req.body.motherId ? await findOwnMother(req, req.body.motherId) : null;
    const request = await prisma.supportRequest.create({
      data: {
        equipperId: req.member.id,
        domain,
        subject,
        details: String(req.body.details || "").trim() || null,
        motherId: mother?.id || null,
      },
      include: REQUEST_INCLUDE,
    });
    req.app.get("io")?.emit("support_request_created", { id: request.id });
    res.status(201).json(request);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Mentor: take a request, reply, mark resolved. Equipper: close their own request.
export const updateSupport = async (req, res) => {
  try {
    const request = await prisma.supportRequest.findUnique({ where: { id: req.params.id } });
    if (!request) return res.status(404).json({ message: "Not found" });
    const data = {};

    if (isEquipper(req)) {
      if (request.equipperId !== req.member.id) return res.status(404).json({ message: "Not found" });
      if (req.body.status === "RESOLVED") data.status = "RESOLVED";
    } else {
      const isMine = request.mentorId === req.member.id;
      const canTake = !request.mentorId && request.status === "OPEN" && request.domain === req.member.domain;
      if (!isMine && !canTake) return res.status(403).json({ message: "This request is handled by another mentor" });
      if (req.body.action === "take" || canTake) {
        data.mentorId = req.member.id;
        data.status = "IN_PROGRESS";
      }
      if (req.body.response !== undefined) data.response = String(req.body.response || "").trim() || null;
      if (["IN_PROGRESS", "RESOLVED"].includes(req.body.status)) data.status = req.body.status;
    }

    res.json(await prisma.supportRequest.update({ where: { id: request.id }, data, include: REQUEST_INCLUDE }));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ── Announcements & resources from HQ ──

export const listAnnouncements = async (req, res) => {
  try {
    res.json(await prisma.announcement.findMany({
      where: { audience: { in: audienceFor(req) } },
      orderBy: [{ isPinned: "desc" }, { createdAt: "desc" }],
    }));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

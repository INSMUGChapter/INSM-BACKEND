import prisma from "../../../utils/db.js";
import bcrypt from "bcryptjs";
import crypto from "crypto";

export const MEMBER_STATUSES = ["ACTIVE", "PAUSED", "INACTIVE"];
export const NOTE_KINDS = ["note", "call", "meeting", "assignment"];
export const REGIONS = ["CENTRAL", "EASTERN", "NORTHERN", "WESTERN"];

// Older equipper applications stored "Parish, Sub-county, District" in the parish field
export const withLocation = (app) => {
  if (app.district || !app.parish || !app.parish.includes(",")) return app;
  const [parish, subCounty, district] = app.parish.split(",").map((part) => part.trim());
  return { ...app, parish, subCounty: subCounty || null, district: district || null };
};

const joinedAt = (app) => app.approvedAt || app.updatedAt;

const ACCESS_SELECT = { id: true, email: true, lastLoginAt: true, mustChangePassword: true, createdAt: true };

// Partner Terminal login and field activity for each member
const fieldActivityByMember = async (ids) => {
  if (!ids.length) return new Map();
  const [users, mothers, pendingReports] = await Promise.all([
    prisma.user.findMany({ where: { applicationId: { in: ids } }, select: { ...ACCESS_SELECT, applicationId: true } }),
    prisma.mother.groupBy({ by: ["equipperId"], where: { equipperId: { in: ids } }, _count: true }),
    prisma.fieldReport.groupBy({ by: ["equipperId"], where: { equipperId: { in: ids }, status: "PENDING" }, _count: true }),
  ]);
  return new Map(ids.map((id) => [id, {
    access: users.find((u) => u.applicationId === id) || null,
    mothersCount: mothers.find((m) => m.equipperId === id)?._count || 0,
    pendingReports: pendingReports.find((r) => r.equipperId === id)?._count || 0,
  }]));
};

const facilitationByMember = async (ids) => {
  if (!ids.length) return new Map();
  const groups = await prisma.tierDelivery.groupBy({
    by: ["facilitatorId"],
    where: { facilitatorId: { in: ids } },
    _sum: { quantity: true },
    _count: true,
  });
  return new Map(groups.map((g) => [g.facilitatorId, { deliveries: g._count, units: g._sum.quantity || 0 }]));
};

export const getNetwork = async (req, res) => {
  try {
    const [approved, pendingLeads] = await Promise.all([
      prisma.application.findMany({ where: { status: "APPROVED" }, orderBy: { applicantName: "asc" } }),
      prisma.application.count({ where: { status: "PENDING" } }),
    ]);
    const ids = approved.map((a) => a.id);
    const [facilitation, notes, fieldActivity] = await Promise.all([
      facilitationByMember(ids),
      ids.length
        ? prisma.memberNote.findMany({ where: { applicationId: { in: ids } }, select: { applicationId: true, date: true }, orderBy: { date: "desc" } })
        : [],
      fieldActivityByMember(ids),
    ]);

    const members = approved.map((app) => {
      const own = notes.filter((n) => n.applicationId === app.id);
      return {
        ...withLocation(app),
        joinedAt: joinedAt(app),
        noteCount: own.length,
        lastActivityAt: own[0]?.date || null,
        facilitated: facilitation.get(app.id) || { deliveries: 0, units: 0 },
        ...fieldActivity.get(app.id),
      };
    });

    const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
    const equippers = members.filter((m) => m.role === "COMMUNITY_EQUIPPER");
    const mentors = members.filter((m) => m.role === "TECHNICAL_MENTOR");
    const countBy = (list, key, keys) => Object.fromEntries(keys.map((k) => [k, list.filter((m) => m[key] === k).length]));
    const distinct = (list, key) => new Set(list.map((m) => m[key]).filter(Boolean).map((v) => v.toLowerCase())).size;

    res.json({
      members,
      summary: {
        total: members.length,
        active: members.filter((m) => m.memberStatus === "ACTIVE").length,
        joinedThisMonth: members.filter((m) => new Date(m.joinedAt) >= startOfMonth).length,
        equippers: equippers.length,
        mentors: mentors.length,
        mentorsByDomain: countBy(mentors, "domain", ["LAW", "FINANCE", "HEALTH", "MISC"]),
        equippersByRegion: countBy(equippers, "region", REGIONS),
        districtsCovered: distinct(equippers, "district"),
        parishesCovered: distinct(equippers, "parish"),
        pendingLeads,
        withAccess: members.filter((m) => m.access).length,
        mothersRegistered: members.reduce((sum, m) => sum + m.mothersCount, 0),
        pendingReports: members.reduce((sum, m) => sum + m.pendingReports, 0),
      },
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const getMember = async (req, res) => {
  try {
    const app = await prisma.application.findUnique({ where: { id: req.params.id } });
    if (!app) {
      return res.status(404).json({ message: "Member not found" });
    }
    const [notes, deliveries] = await Promise.all([
      prisma.memberNote.findMany({ where: { applicationId: app.id }, orderBy: [{ date: "desc" }, { createdAt: "desc" }] }),
      prisma.tierDelivery.findMany({
        where: { facilitatorId: app.id },
        orderBy: { date: "desc" },
        include: { tier: { select: { id: true, title: true, unitName: true } } },
      }),
    ]);
    const activity = (await fieldActivityByMember([app.id])).get(app.id);
    res.json({ ...withLocation(app), joinedAt: joinedAt(app), notes, deliveries, ...activity });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const updateMember = async (req, res) => {
  try {
    const data = {};
    if (req.body.memberStatus !== undefined) {
      if (!MEMBER_STATUSES.includes(req.body.memberStatus)) {
        return res.status(400).json({ message: "Invalid member status" });
      }
      data.memberStatus = req.body.memberStatus;
    }
    for (const field of ["applicantName", "email", "phoneNumber", "district", "subCounty", "parish", "linkedInUrl"]) {
      if (req.body[field] !== undefined) data[field] = String(req.body[field] || "").trim() || null;
    }
    if (data.applicantName === null) delete data.applicantName;
    if (data.email === null) delete data.email;
    if (req.body.region !== undefined) {
      const region = String(req.body.region || "").toUpperCase();
      if (region && !REGIONS.includes(region)) {
        return res.status(400).json({ message: "Invalid region" });
      }
      data.region = region || null;
    }
    const app = await prisma.application.update({ where: { id: req.params.id }, data });
    res.json(withLocation(app));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const addNote = async (req, res) => {
  try {
    const app = await prisma.application.findUnique({ where: { id: req.params.id } });
    if (!app) {
      return res.status(404).json({ message: "Member not found" });
    }
    const body = String(req.body.body || "").trim();
    if (!body) {
      return res.status(400).json({ message: "Write something to log" });
    }
    const author = req.user?.id ? await prisma.user.findUnique({ where: { id: req.user.id }, select: { name: true, email: true } }) : null;
    const note = await prisma.memberNote.create({
      data: {
        applicationId: app.id,
        body,
        kind: NOTE_KINDS.includes(req.body.kind) ? req.body.kind : "note",
        date: req.body.date ? new Date(req.body.date) : new Date(),
        createdBy: req.user?.id || null,
        createdByName: author?.name || author?.email || null,
      },
    });
    res.status(201).json(note);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const deleteNote = async (req, res) => {
  try {
    const { id, noteId } = req.params;
    const note = await prisma.memberNote.findUnique({ where: { id: noteId } });
    if (!note || note.applicationId !== id) {
      return res.status(404).json({ message: "Note not found" });
    }
    await prisma.memberNote.delete({ where: { id: noteId } });
    res.json({ message: "Note deleted" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ── Partner Terminal access ──

const generatePassword = () => {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
  return Array.from(crypto.randomBytes(10), (b) => chars[b % chars.length]).join("");
};

// Creates the member's login (or resets its password) and returns a one-time temporary password
export const inviteMember = async (req, res) => {
  try {
    const app = await prisma.application.findUnique({ where: { id: req.params.id } });
    if (!app || app.status !== "APPROVED") {
      return res.status(404).json({ message: "Only approved network members can be invited" });
    }
    if (!app.email) {
      return res.status(400).json({ message: "This member has no email address to sign in with. Add one under Details first." });
    }
    const email = app.email.trim().toLowerCase();
    const role = app.role === "COMMUNITY_EQUIPPER" ? "EQUIPPER" : "MENTOR";

    const existing = (await prisma.user.findFirst({ where: { applicationId: app.id } }))
      || (await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } } }));
    if (existing && (existing.role === "ADMIN" || (existing.applicationId && existing.applicationId !== app.id))) {
      return res.status(409).json({ message: `${email} is already used by another account.` });
    }

    const tempPassword = generatePassword();
    const data = {
      email,
      name: app.applicantName,
      phone: app.phoneNumber || null,
      role,
      applicationId: app.id,
      password: await bcrypt.hash(tempPassword, 10),
      mustChangePassword: true,
    };
    const user = existing
      ? await prisma.user.update({ where: { id: existing.id }, data, select: ACCESS_SELECT })
      : await prisma.user.create({ data, select: ACCESS_SELECT });

    res.json({ access: user, email, tempPassword, isNew: !existing });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const removeAccess = async (req, res) => {
  try {
    const { count } = await prisma.user.deleteMany({
      where: { applicationId: req.params.id, role: { in: ["EQUIPPER", "MENTOR", "PARTNER"] } },
    });
    if (!count) {
      return res.status(404).json({ message: "This member has no Partner Terminal login" });
    }
    res.json({ message: "Partner Terminal access removed" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

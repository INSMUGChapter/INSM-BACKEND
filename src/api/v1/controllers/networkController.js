import prisma from "../../../utils/db.js";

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
    const [facilitation, notes] = await Promise.all([
      facilitationByMember(ids),
      ids.length
        ? prisma.memberNote.findMany({ where: { applicationId: { in: ids } }, select: { applicationId: true, date: true }, orderBy: { date: "desc" } })
        : [],
    ]);

    const members = approved.map((app) => {
      const own = notes.filter((n) => n.applicationId === app.id);
      return {
        ...withLocation(app),
        joinedAt: joinedAt(app),
        noteCount: own.length,
        lastActivityAt: own[0]?.date || null,
        facilitated: facilitation.get(app.id) || { deliveries: 0, units: 0 },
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
    res.json({ ...withLocation(app), joinedAt: joinedAt(app), notes, deliveries });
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

import prisma from "../../../utils/db.js";

// HQ side of the Partner Terminal: review field reports, oversee support requests,
// post announcements, and see registered mothers. All routes are admin-only.

// ── Field reports (handouts reported by equippers) ──

export const listFieldReports = async (req, res) => {
  try {
    const status = ["PENDING", "APPROVED", "REJECTED"].includes(req.query.status) ? req.query.status : undefined;
    const reports = await prisma.fieldReport.findMany({
      where: status ? { status } : {},
      orderBy: { createdAt: "desc" },
      include: {
        equipper: { select: { id: true, applicantName: true, parish: true, district: true, region: true } },
        tier: { select: { id: true, title: true, unitName: true } },
      },
    });
    const motherIds = [...new Set(reports.flatMap((r) => r.motherIds))];
    const mothers = motherIds.length
      ? await prisma.mother.findMany({ where: { id: { in: motherIds } }, select: { id: true, fullName: true, phone: true, passbookNumber: true } })
      : [];
    res.json(reports.map((r) => ({ ...r, mothers: mothers.filter((m) => r.motherIds.includes(m.id)) })));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Approving turns the report into a Seed-a-Cooperative delivery credited to the equipper
export const approveFieldReport = async (req, res) => {
  try {
    const report = await prisma.fieldReport.findUnique({
      where: { id: req.params.id },
      include: { tier: true, equipper: true },
    });
    if (!report) return res.status(404).json({ message: "Report not found" });
    if (report.status !== "PENDING") return res.status(400).json({ message: "This report has already been reviewed" });

    const quantity = parseInt(req.body.quantity) || report.quantity;
    if (!(quantity > 0)) return res.status(400).json({ message: "Quantity must be at least 1" });

    const mothers = report.motherIds.length
      ? await prisma.mother.findMany({ where: { id: { in: report.motherIds } } })
      : [];
    const recipients = mothers
      .map((m) => [m.fullName, m.phone, m.passbookNumber].filter(Boolean).join(", "))
      .join("\n");

    const delivery = await prisma.tierDelivery.create({
      data: {
        tierId: report.tierId,
        date: report.date,
        quantity,
        parish: report.parish || report.equipper.parish?.split(",")[0]?.trim() || null,
        region: report.equipper.region || null,
        recipients: recipients || null,
        note: [report.note, req.body.reviewNote].filter(Boolean).join(" · ") || "Reported from the Partner Terminal",
        photo: report.photo,
        facilitatorId: report.equipperId,
        createdBy: req.user?.id || null,
      },
    });

    // Mothers in a passbook handout now have their passbook
    if (/passbook/i.test(report.tier.unitName || "") && mothers.length) {
      await prisma.mother.updateMany({ where: { id: { in: mothers.map((m) => m.id) } }, data: { passbookIssuedAt: report.date } });
    }

    const updated = await prisma.fieldReport.update({
      where: { id: report.id },
      data: {
        status: "APPROVED",
        quantity,
        reviewNote: String(req.body.reviewNote || "").trim() || null,
        reviewedBy: req.user?.id || null,
        reviewedAt: new Date(),
        deliveryId: delivery.id,
      },
    });
    res.json(updated);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const rejectFieldReport = async (req, res) => {
  try {
    const report = await prisma.fieldReport.findUnique({ where: { id: req.params.id } });
    if (!report) return res.status(404).json({ message: "Report not found" });
    if (report.status !== "PENDING") return res.status(400).json({ message: "This report has already been reviewed" });
    const reviewNote = String(req.body.reviewNote || "").trim();
    if (!reviewNote) return res.status(400).json({ message: "Tell the equipper why, so they can correct and resubmit" });
    res.json(await prisma.fieldReport.update({
      where: { id: report.id },
      data: { status: "REJECTED", reviewNote, reviewedBy: req.user?.id || null, reviewedAt: new Date() },
    }));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ── Support requests (oversight) ──

const REQUEST_INCLUDE = {
  mother: { select: { id: true, fullName: true, phone: true, village: true } },
  equipper: { select: { id: true, applicantName: true, phoneNumber: true, parish: true, district: true } },
  mentor: { select: { id: true, applicantName: true, domain: true } },
};

export const listSupportRequests = async (req, res) => {
  try {
    const status = ["OPEN", "IN_PROGRESS", "RESOLVED"].includes(req.query.status) ? req.query.status : undefined;
    res.json(await prisma.supportRequest.findMany({
      where: status ? { status } : {},
      orderBy: { createdAt: "desc" },
      include: REQUEST_INCLUDE,
    }));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// HQ can assign a mentor or change the status
export const updateSupportRequest = async (req, res) => {
  try {
    const data = {};
    if (req.body.mentorId !== undefined) {
      if (req.body.mentorId) {
        const mentor = await prisma.application.findFirst({ where: { id: req.body.mentorId, role: "TECHNICAL_MENTOR", status: "APPROVED" } });
        if (!mentor) return res.status(400).json({ message: "Choose an approved Technical Mentor" });
        data.mentorId = mentor.id;
        data.status = "IN_PROGRESS";
      } else {
        data.mentorId = null;
        data.status = "OPEN";
      }
    }
    if (["OPEN", "IN_PROGRESS", "RESOLVED"].includes(req.body.status)) data.status = req.body.status;
    res.json(await prisma.supportRequest.update({ where: { id: req.params.id }, data, include: REQUEST_INCLUDE }));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ── Announcements & resources ──

const pickAnnouncement = (body) => {
  const data = {};
  if (body.title !== undefined) data.title = String(body.title || "").trim();
  if (body.body !== undefined) data.body = String(body.body || "").trim();
  if (body.link !== undefined) data.link = String(body.link || "").trim() || null;
  if (body.audience !== undefined) data.audience = ["ALL", "EQUIPPERS", "MENTORS"].includes(body.audience) ? body.audience : "ALL";
  if (body.isPinned !== undefined) data.isPinned = !!body.isPinned;
  return data;
};

export const listAllAnnouncements = async (req, res) => {
  try {
    res.json(await prisma.announcement.findMany({ orderBy: [{ isPinned: "desc" }, { createdAt: "desc" }] }));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const createAnnouncement = async (req, res) => {
  try {
    const data = pickAnnouncement(req.body);
    if (!data.title || !data.body) return res.status(400).json({ message: "A title and a message are required" });
    const author = await prisma.user.findUnique({ where: { id: req.user.id }, select: { name: true, email: true } });
    const announcement = await prisma.announcement.create({
      data: { ...data, createdBy: req.user.id, createdByName: author?.name || author?.email || null },
    });
    req.app.get("io")?.emit("announcement_posted", { id: announcement.id });
    res.status(201).json(announcement);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const updateAnnouncement = async (req, res) => {
  try {
    const data = pickAnnouncement(req.body);
    if (data.title === "" || data.body === "") return res.status(400).json({ message: "A title and a message are required" });
    res.json(await prisma.announcement.update({ where: { id: req.params.id }, data }));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const deleteAnnouncement = async (req, res) => {
  try {
    await prisma.announcement.delete({ where: { id: req.params.id } });
    res.json({ message: "Announcement deleted" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ── Mothers registered across the network (read-only for HQ) ──

export const listAllMothers = async (req, res) => {
  try {
    const where = req.query.equipperId ? { equipperId: req.query.equipperId } : {};
    res.json(await prisma.mother.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: { equipper: { select: { id: true, applicantName: true } } },
    }));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

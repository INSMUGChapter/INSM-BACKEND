import prisma from "../../../utils/db.js";

export const getApplications = async (req, res) => {
  try {
    const { role, status } = req.query;
    const where = {};
    if (role) where.role = role;
    if (status) where.status = status;

    const applications = await prisma.application.findMany({
      where,
      orderBy: { submissionDate: "desc" },
    });
    res.json(applications);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const createApplication = async (req, res) => {
  try {
    const { applicantName, email, phoneNumber, role, domain, linkedInUrl, region, parish, district, subCounty, leadershipConnection } = req.body;
    const application = await prisma.application.create({
      data: {
        applicantName, email, phoneNumber, role, domain, linkedInUrl, parish, district, subCounty, leadershipConnection,
        region: region ? String(region).toUpperCase() : region,
      },
    });

    // Emit socket event
    req.app.get("io")?.emit("new_application", application);

    res.status(201).json(application);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const updateApplicationStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    if (!["PENDING", "APPROVED", "REJECTED"].includes(status)) {
      return res.status(400).json({ message: "Invalid status" });
    }
    const existing = await prisma.application.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ message: "Application not found" });
    }
    // Approving adds them to the Equippers Network; keep the first approval date as their join date
    const application = await prisma.application.update({
      where: { id },
      data: {
        status,
        ...(status === "APPROVED" && !existing.approvedAt ? { approvedAt: new Date(), memberStatus: "ACTIVE" } : {}),
      },
    });

    // Emit socket event
    req.app.get("io")?.emit("application_status_updated", application);

    res.json(application);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

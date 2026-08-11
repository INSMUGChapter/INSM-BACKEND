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
    const { applicantName, email, phoneNumber, role, domain, linkedInUrl, region, parish, leadershipConnection } = req.body;
    const application = await prisma.application.create({
      data: { applicantName, email, phoneNumber, role, domain, linkedInUrl, region, parish, leadershipConnection },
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
    const application = await prisma.application.update({
      where: { id },
      data: { status },
    });

    // Emit socket event
    req.app.get("io")?.emit("application_status_updated", application);

    res.json(application);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

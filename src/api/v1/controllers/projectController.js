import prisma from "../../../utils/db.js";
import { v4 as uuidv4 } from "uuid";
import { getUsdToUgxRate, convertAmount, EXCHANGE_RATE_KEY } from "../../../utils/currency.js";
import { projectPhotoIds, photoIdsIn } from "../../../utils/photoUsage.js";
import { cleanupUnusedPhotos } from "./photoController.js";

const PROJECT_FIELDS = [
  "title", "description", "category", "subcategory", "status", "location", "story", "extendedStory",
  "coverImage", "storyImage", "galleryImages", "mothersEmpowered", "saccosFunded", "openingCapitalDeployed",
  "currency", "goalAmount", "openingBalance", "isPublished",
];

const parseMoney = (text) => parseFloat(String(text || "0").replace(/[^0-9.]/g, "")) || 0;

// Imported projects still carry capital deployed as text ("$24,000") until they are next saved
const openingCapitalOf = (project) => project.openingCapitalDeployed || parseMoney(project.capitalDeployed);

const MONEY_EPSILON = 0.01; // ignore float rounding when comparing amounts

const formatMoney = (amount, currency) =>
  `${currency === "USD" ? "$" : `${currency} `}${Math.round(amount).toLocaleString()}`;

// Settled money in vs money deployed for one project, in its own currency. Pending PesaPal payments
// don't count. Pass excludeEntryId / excludePaymentId to see the position without that record.
const fundsPosition = async (project, { excludeEntryId, excludePaymentId } = {}) => {
  const rate = await getUsdToUgxRate();
  const payments = await prisma.payment.findMany({
    where: { projectId: project.id, status: "SUCCESS" },
    select: { id: true, amount: true, currency: true },
  });
  const entries = await prisma.impactEntry.findMany({
    where: { projectId: project.id },
    select: { id: true, capitalDeployed: true, currency: true },
  });

  const toProject = (amount, currency) => convertAmount(amount, currency, project.currency, rate);
  const raised = project.openingBalance + payments
    .filter((p) => p.id !== excludePaymentId)
    .reduce((sum, p) => sum + toProject(p.amount, p.currency), 0);
  const deployed = openingCapitalOf(project) + entries
    .filter((e) => e.id !== excludeEntryId)
    .reduce((sum, e) => sum + toProject(e.capitalDeployed, e.currency), 0);

  return { raised, deployed, available: raised - deployed, rate, toProject };
};

// Capital deployed can't exceed what the project has raised. Only increases are checked, so
// projects that are already over (e.g. from imported figures) can still have other details edited.
const checkDeployment = async (project, { amount, currency, previousAmount = 0, previousCurrency, excludeEntryId }) => {
  const position = await fundsPosition(project, { excludeEntryId });
  const requested = position.toProject(amount, currency);
  const previous = position.toProject(previousAmount, previousCurrency || currency);
  if (requested <= previous + MONEY_EPSILON || requested <= position.available + MONEY_EPSILON) return null;

  const available = Math.max(position.available, 0);
  const availableInEntryCurrency = convertAmount(available, project.currency, currency, position.rate);
  return `Only ${formatMoney(availableInEntryCurrency, currency)} is available to deploy on this project. ` +
    "If more money came in, record it as a contribution first.";
};

const pickProjectData = (body) => {
  const data = {};
  for (const field of PROJECT_FIELDS) {
    if (body[field] !== undefined) data[field] = body[field];
  }
  for (const field of ["mothersEmpowered", "saccosFunded"]) {
    if (data[field] !== undefined) data[field] = parseInt(data[field]) || 0;
  }
  if (data.openingBalance !== undefined) data.openingBalance = parseFloat(data.openingBalance) || 0;
  if (data.openingCapitalDeployed !== undefined) {
    data.openingCapitalDeployed = parseFloat(data.openingCapitalDeployed) || 0;
    data.capitalDeployed = null; // the numeric field replaces the legacy text from now on
  }
  if (data.goalAmount !== undefined) data.goalAmount = data.goalAmount === "" || data.goalAmount === null ? null : parseFloat(data.goalAmount);
  if (data.currency) data.currency = data.currency.toUpperCase();
  return data;
};

const slugify = (text) =>
  text.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "project";

const uniqueSlug = async (title, excludeId) => {
  const base = slugify(title);
  let slug = base;
  for (let n = 2; ; n++) {
    const existing = await prisma.project.findUnique({ where: { slug } });
    if (!existing || existing.id === excludeId) return slug;
    slug = `${base}-${n}`;
  }
};

// Accepts an ObjectId, a slug, or a legacy numeric id from the old projects.json
const findProjectWhere = (idOrSlug) => {
  if (/^[0-9a-fA-F]{24}$/.test(idOrSlug)) return { id: idOrSlug };
  if (/^\d+$/.test(idOrSlug)) return { legacyId: parseInt(idOrSlug) };
  return { slug: idOrSlug };
};

// Adds raised/progress/donor figures from settled payments and impact figures from the impact log,
// all in each project's own currency
export const withTotals = async (projects) => {
  if (projects.length === 0) return [];
  const rate = await getUsdToUgxRate();
  const projectIds = projects.map((p) => p.id);
  const payments = await prisma.payment.findMany({
    where: { projectId: { in: projectIds }, status: "SUCCESS" },
    select: { projectId: true, amount: true, currency: true, donorEmail: true, donorFirstName: true, donorLastName: true, isManual: true },
  });
  const impactEntries = await prisma.impactEntry.findMany({
    where: { projectId: { in: projectIds } },
    select: { projectId: true, mothersSupported: true, saccosFunded: true, capitalDeployed: true, currency: true },
  });

  return projects.map((project) => {
    const own = payments.filter((p) => p.projectId === project.id);
    const sumIn = (list) => list.reduce((sum, p) => sum + convertAmount(p.amount, p.currency, project.currency, rate), 0);
    const pesapalRaised = sumIn(own.filter((p) => !p.isManual));
    const manualRaised = sumIn(own.filter((p) => p.isManual));
    const raised = project.openingBalance + pesapalRaised + manualRaised;
    const donors = new Set(own.map((p) => (p.donorEmail || `${p.donorFirstName} ${p.donorLastName}`).toLowerCase()));

    const entries = impactEntries.filter((e) => e.projectId === project.id);
    const openingCapitalDeployed = openingCapitalOf(project);
    const capitalDeployed = openingCapitalDeployed + entries.reduce(
      (sum, e) => sum + convertAmount(e.capitalDeployed, e.currency, project.currency, rate), 0,
    );

    return {
      ...project,
      openingCapitalDeployed,
      impact: {
        mothersSupported: project.mothersEmpowered + entries.reduce((sum, e) => sum + e.mothersSupported, 0),
        saccosFunded: project.saccosFunded + entries.reduce((sum, e) => sum + e.saccosFunded, 0),
        capitalDeployed,
        balance: raised - capitalDeployed,
        entryCount: entries.length,
      },
      raised,
      pesapalRaised,
      manualRaised,
      donorCount: donors.size,
      contributionCount: own.length,
      progress: project.goalAmount ? Math.min(raised / project.goalAmount, 1) : null,
    };
  });
};

// Drops internal-only figures (funding breakdown, unspent balance) before sending to the website
const toPublicProject = ({ openingBalance, pesapalRaised, manualRaised, openingCapitalDeployed, capitalDeployed, impact, ...rest }) => ({
  ...rest,
  impact: { mothersSupported: impact.mothersSupported, saccosFunded: impact.saccosFunded, capitalDeployed: impact.capitalDeployed },
});

// ── Public ──

export const getPublishedProjects = async (req, res) => {
  try {
    const projects = await prisma.project.findMany({
      where: { isPublished: true },
      orderBy: { createdAt: "desc" },
    });
    const result = await withTotals(projects);
    res.json(result.map(toPublicProject));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const getPublishedProject = async (req, res) => {
  try {
    const project = await prisma.project.findFirst({
      where: { ...findProjectWhere(req.params.idOrSlug), isPublished: true },
    });
    if (!project) {
      return res.status(404).json({ message: "Project not found" });
    }
    const [withFigures] = await withTotals([project]);
    const updates = await prisma.impactEntry.findMany({
      where: { projectId: project.id, isPublic: true },
      orderBy: { date: "desc" },
      select: { id: true, date: true, title: true, note: true, photo: true, mothersSupported: true, saccosFunded: true, capitalDeployed: true, currency: true },
    });
    res.json({ ...toPublicProject(withFigures), updates });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ── Admin ──

export const getManagedProjects = async (req, res) => {
  try {
    const projects = await prisma.project.findMany({ orderBy: { createdAt: "desc" } });
    const result = await withTotals(projects);
    const rate = await getUsdToUgxRate();

    const raisedUsd = result.reduce((sum, p) => sum + convertAmount(p.raised, p.currency, "USD", rate), 0);
    const donorEmails = await prisma.payment.findMany({
      where: { projectId: { in: projects.map((p) => p.id) }, status: "SUCCESS" },
      select: { donorEmail: true, donorFirstName: true, donorLastName: true },
    });

    res.json({
      projects: result,
      summary: {
        raisedUsd,
        raisedUgx: raisedUsd * rate,
        totalProjects: result.length,
        upcoming: result.filter((p) => p.status === "UPCOMING").length,
        fullyFunded: result.filter((p) => p.status === "FULLY_FUNDED").length,
        completed: result.filter((p) => p.status === "COMPLETED").length,
        donorCount: new Set(donorEmails.map((p) => (p.donorEmail || `${p.donorFirstName} ${p.donorLastName}`).toLowerCase())).size,
        usdToUgxRate: rate,
      },
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const getManagedProject = async (req, res) => {
  try {
    const project = await prisma.project.findFirst({ where: findProjectWhere(req.params.id) });
    if (!project) {
      return res.status(404).json({ message: "Project not found" });
    }
    const [withFigures] = await withTotals([project]);
    const contributions = await prisma.payment.findMany({
      where: { projectId: project.id },
      orderBy: { createdAt: "desc" },
    });
    const impactEntries = await prisma.impactEntry.findMany({
      where: { projectId: project.id },
      orderBy: { date: "desc" },
    });
    res.json({ ...withFigures, contributions, impactEntries, usdToUgxRate: await getUsdToUgxRate() });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const createProject = async (req, res) => {
  try {
    const data = pickProjectData(req.body);
    if (!data.title || !data.description || !data.category || !data.subcategory) {
      return res.status(400).json({ message: "Title, description, category and subcategory are required" });
    }
    const project = await prisma.project.create({
      data: { ...data, slug: await uniqueSlug(data.title) },
    });
    res.status(201).json(project);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const updateProject = async (req, res) => {
  try {
    const { id } = req.params;
    const data = pickProjectData(req.body);
    if (data.title) data.slug = await uniqueSlug(data.title, id);

    // Changing opening figures or currency must not leave more deployed than raised
    const existing = await prisma.project.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ message: "Project not found" });
    }
    const before = await fundsPosition(existing);
    const after = await fundsPosition({ ...existing, ...data });
    if (after.available < -MONEY_EPSILON && after.available < before.available - MONEY_EPSILON) {
      const currency = data.currency || existing.currency;
      return res.status(400).json({
        message: `These opening figures would leave ${formatMoney(after.deployed, currency)} deployed against only ` +
          `${formatMoney(after.raised, currency)} raised. Raise the opening balance or lower the opening capital deployed.`,
      });
    }

    const project = await prisma.project.update({ where: { id }, data });

    // Images removed from the project in this edit are deleted unless used elsewhere
    const kept = new Set(projectPhotoIds(project));
    await cleanupUnusedPhotos(projectPhotoIds(existing).filter((photoId) => !kept.has(photoId)));

    res.json(project);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const deleteProject = async (req, res) => {
  try {
    const { id } = req.params;
    // Payments are financial records; never delete a project that has any
    const paymentCount = await prisma.payment.count({ where: { projectId: id } });
    if (paymentCount > 0) {
      return res.status(409).json({
        message: `This project has ${paymentCount} contribution(s) recorded. Unpublish it instead so its records are kept.`,
      });
    }
    const project = await prisma.project.findUnique({ where: { id } });
    const entries = await prisma.impactEntry.findMany({ where: { projectId: id }, select: { photo: true } });
    await prisma.impactEntry.deleteMany({ where: { projectId: id } });
    await prisma.project.delete({ where: { id } });

    if (project) {
      await cleanupUnusedPhotos([...projectPhotoIds(project), ...entries.flatMap((e) => photoIdsIn(e.photo))]);
    }
    res.json({ message: "Project deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Offline money (cash, bank transfer, ...) recorded by an admin
export const addContribution = async (req, res) => {
  try {
    const project = await prisma.project.findUnique({ where: { id: req.params.id } });
    if (!project) {
      return res.status(404).json({ message: "Project not found" });
    }

    const { donorName = "", donorEmail, donorPhone, amount, currency = project.currency, paymentMethod, receivedAt, note } = req.body;
    if (!amount || isNaN(amount) || parseFloat(amount) <= 0) {
      return res.status(400).json({ message: "Invalid amount" });
    }
    const [firstName, ...rest] = donorName.trim().split(/\s+/);

    const contribution = await prisma.payment.create({
      data: {
        userId: req.user?.id || null,
        amount: parseFloat(amount),
        currency: currency.toUpperCase(),
        status: "SUCCESS",
        type: "ONE_TIME",
        tierTitle: `Project: ${project.title}`,
        donorFirstName: firstName || "Anonymous",
        donorLastName: rest.join(" "),
        donorEmail: donorEmail || null,
        donorPhone: donorPhone || null,
        orderTrackingId: `MANUAL-${uuidv4()}`, // unique index on this field; give every manual entry its own reference
        paymentMethod: paymentMethod || "Other",
        description: note || null,
        projectId: project.id,
        isManual: true,
        ...(receivedAt ? { createdAt: new Date(receivedAt) } : {}),
      },
    });
    res.status(201).json(contribution);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const deleteContribution = async (req, res) => {
  try {
    const { id, paymentId } = req.params;
    const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
    if (!payment || payment.projectId !== id) {
      return res.status(404).json({ message: "Contribution not found" });
    }
    if (!payment.isManual) {
      return res.status(400).json({ message: "Only manually recorded contributions can be deleted" });
    }

    const project = await prisma.project.findUnique({ where: { id } });
    const after = await fundsPosition(project, { excludePaymentId: paymentId });
    if (after.available < -MONEY_EPSILON) {
      return res.status(400).json({
        message: `${formatMoney(after.deployed, project.currency)} of this project's funds is already deployed; ` +
          "deleting this contribution would leave a negative balance. Adjust the impact log first.",
      });
    }

    await prisma.payment.delete({ where: { id: paymentId } });
    res.json({ message: "Contribution deleted" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

const pickImpactData = (body) => {
  const data = {};
  if (body.date !== undefined) data.date = new Date(body.date);
  if (body.title !== undefined) data.title = String(body.title).trim();
  if (body.note !== undefined) data.note = body.note || null;
  if (body.photo !== undefined) data.photo = body.photo || null;
  if (body.isPublic !== undefined) data.isPublic = !!body.isPublic;
  if (body.currency !== undefined) data.currency = String(body.currency).toUpperCase();
  for (const field of ["mothersSupported", "saccosFunded"]) {
    if (body[field] !== undefined) data[field] = parseInt(body[field]) || 0;
  }
  if (body.capitalDeployed !== undefined) data.capitalDeployed = parseFloat(body.capitalDeployed) || 0;
  return data;
};

const validateImpact = (data) => {
  if (data.title !== undefined && !data.title) return "Describe what happened";
  if (data.date !== undefined && isNaN(data.date)) return "Invalid date";
  if ([data.mothersSupported, data.saccosFunded, data.capitalDeployed].some((n) => n < 0)) return "Figures can't be negative";
  return null;
};

export const addImpactEntry = async (req, res) => {
  try {
    const project = await prisma.project.findUnique({ where: { id: req.params.id } });
    if (!project) {
      return res.status(404).json({ message: "Project not found" });
    }
    const data = { date: new Date(), currency: project.currency, ...pickImpactData(req.body) };
    const error = validateImpact({ title: "", ...data })
      || await checkDeployment(project, { amount: data.capitalDeployed || 0, currency: data.currency });
    if (error) {
      return res.status(400).json({ message: error });
    }
    const entry = await prisma.impactEntry.create({
      data: { ...data, projectId: project.id, createdBy: req.user?.id || null },
    });
    res.status(201).json(entry);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const updateImpactEntry = async (req, res) => {
  try {
    const { id, entryId } = req.params;
    const entry = await prisma.impactEntry.findUnique({ where: { id: entryId } });
    if (!entry || entry.projectId !== id) {
      return res.status(404).json({ message: "Impact entry not found" });
    }
    const data = pickImpactData(req.body);
    const project = await prisma.project.findUnique({ where: { id } });
    const error = validateImpact(data) || await checkDeployment(project, {
      amount: data.capitalDeployed ?? entry.capitalDeployed,
      currency: data.currency || entry.currency,
      previousAmount: entry.capitalDeployed,
      previousCurrency: entry.currency,
      excludeEntryId: entryId,
    });
    if (error) {
      return res.status(400).json({ message: error });
    }
    const updated = await prisma.impactEntry.update({ where: { id: entryId }, data });
    if (entry.photo !== updated.photo) await cleanupUnusedPhotos(photoIdsIn(entry.photo));
    res.json(updated);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const deleteImpactEntry = async (req, res) => {
  try {
    const { id, entryId } = req.params;
    const entry = await prisma.impactEntry.findUnique({ where: { id: entryId } });
    if (!entry || entry.projectId !== id) {
      return res.status(404).json({ message: "Impact entry not found" });
    }
    await prisma.impactEntry.delete({ where: { id: entryId } });
    await cleanupUnusedPhotos(photoIdsIn(entry.photo));
    res.json({ message: "Impact entry deleted" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const getExchangeRate = async (req, res) => {
  try {
    res.json({ usdToUgxRate: await getUsdToUgxRate() });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const updateExchangeRate = async (req, res) => {
  try {
    const rate = parseFloat(req.body.usdToUgxRate);
    if (!(rate > 0)) {
      return res.status(400).json({ message: "Exchange rate must be a positive number" });
    }
    await prisma.systemMetric.upsert({
      where: { key: EXCHANGE_RATE_KEY },
      update: { value: String(rate) },
      create: { key: EXCHANGE_RATE_KEY, value: String(rate) },
    });
    res.json({ usdToUgxRate: rate });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

import prisma from "../../../utils/db.js";
import { v4 as uuidv4 } from "uuid";
import { getUsdToUgxRate, convertAmount } from "../../../utils/currency.js";

export const FREQUENCIES = ["once", "weekly", "monthly"];
const CURRENCIES = ["USD", "UGX"];
const COLORS = ["lilac", "teal", "gold", "brown"];
export const GENERAL_ID = "general";
export const GENERAL_TITLE = "General Donation";

// Gifts not tied to a programme, project or Seed-a-Cooperative tier
// (older payments simply lack these fields, which an "= null" filter doesn't match in MongoDB)
const notSet = (field) => ({ OR: [{ [field]: null }, { [field]: { isSet: false } }] });
const generalWhere = {
  AND: [
    notSet("programId"), notSet("projectId"), notSet("tierId"),
    { OR: [{ tierTitle: GENERAL_TITLE }, ...notSet("tierTitle").OR] },
  ],
};
const isGeneral = (p) => !p.programId && !p.projectId && !p.tierId && (!p.tierTitle || p.tierTitle === GENERAL_TITLE);

const slugify = (text) => text.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "program";

const uniqueSlug = async (title, excludeId) => {
  const base = slugify(title);
  let slug = base;
  for (let n = 2; ; n++) {
    const existing = await prisma.program.findUnique({ where: { slug } });
    if (!existing || existing.id === excludeId) return slug;
    slug = `${base}-${n}`;
  }
};

const pickProgramData = (body) => {
  const data = {};
  for (const field of ["title", "subtitle", "description", "quote", "buttonLabel"]) {
    if (body[field] !== undefined) data[field] = String(body[field] || "").trim() || null;
  }
  if (data.title === null) delete data.title;
  if (body.bullets !== undefined) {
    const list = Array.isArray(body.bullets) ? body.bullets : String(body.bullets).split("\n");
    data.bullets = list.map((b) => String(b).trim()).filter(Boolean);
  }
  if (body.amount !== undefined) data.amount = parseFloat(body.amount) || 0;
  if (body.currency !== undefined) data.currency = CURRENCIES.includes(String(body.currency).toUpperCase()) ? String(body.currency).toUpperCase() : "UGX";
  if (body.frequency !== undefined) data.frequency = FREQUENCIES.includes(body.frequency) ? body.frequency : "once";
  if (body.color !== undefined) data.color = COLORS.includes(body.color) ? body.color : "lilac";
  if (body.allowCustomAmount !== undefined) data.allowCustomAmount = !!body.allowCustomAmount;
  if (body.isPublished !== undefined) data.isPublished = !!body.isPublished;
  if (body.sortOrder !== undefined) data.sortOrder = parseInt(body.sortOrder) || 0;
  if (body.goalAmount !== undefined) data.goalAmount = parseFloat(body.goalAmount) > 0 ? parseFloat(body.goalAmount) : null;
  if (body.goalSupporters !== undefined) data.goalSupporters = parseInt(body.goalSupporters) > 0 ? parseInt(body.goalSupporters) : null;
  return data;
};

const donorKey = (p) => (p.donorEmail || `${p.donorFirstName} ${p.donorLastName}`).toLowerCase();

// Raised (in the programme's currency and USD), supporters, this month, pending, goal progress
const figuresFor = (payments, currency, rate, goals = {}) => {
  const settled = payments.filter((p) => p.status === "SUCCESS");
  const startOfMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  const sumIn = (list, target) => list.reduce((sum, p) => sum + convertAmount(p.amount, p.currency, target, rate), 0);
  const raised = sumIn(settled, currency);
  const supporterCount = new Set(settled.map(donorKey)).size;

  return {
    raised,
    raisedUsd: sumIn(settled, "USD"),
    raisedThisMonth: sumIn(settled.filter((p) => new Date(p.createdAt) >= startOfMonth), currency),
    donationCount: settled.length,
    supporterCount,
    recurringSupporters: new Set(settled.filter((p) => p.type === "RECURRING").map(donorKey)).size,
    pendingCount: payments.filter((p) => p.status === "PENDING").length,
    lastPaymentAt: settled[0]?.createdAt || null,
    amountProgress: goals.goalAmount ? Math.min(raised / goals.goalAmount, 1) : null,
    supporterProgress: goals.goalSupporters ? Math.min(supporterCount / goals.goalSupporters, 1) : null,
  };
};

const PAYMENT_SELECT = {
  programId: true, projectId: true, tierId: true, tierTitle: true, status: true, type: true,
  amount: true, currency: true, donorEmail: true, donorFirstName: true, donorLastName: true, createdAt: true,
};

const withFigures = async (programs) => {
  const rate = await getUsdToUgxRate();
  const payments = programs.length
    ? await prisma.payment.findMany({
      where: { programId: { in: programs.map((p) => p.id) }, status: { in: ["SUCCESS", "PENDING"] } },
      orderBy: { createdAt: "desc" },
      select: PAYMENT_SELECT,
    })
    : [];
  return programs.map((program) => ({
    ...program,
    figures: figuresFor(payments.filter((p) => p.programId === program.id), program.currency, rate, program),
  }));
};

const generalFigures = async () => {
  const rate = await getUsdToUgxRate();
  const payments = (await prisma.payment.findMany({
    where: { status: { in: ["SUCCESS", "PENDING"] } },
    orderBy: { createdAt: "desc" },
    select: PAYMENT_SELECT,
  })).filter(isGeneral);
  return figuresFor(payments, "USD", rate);
};

const GENERAL_PROGRAM = {
  id: GENERAL_ID,
  title: GENERAL_TITLE,
  description: "Gifts made without choosing a programme, project or tier.",
  currency: "USD",
  isBuiltIn: true,
};

// ── Public ──

export const getPublishedPrograms = async (req, res) => {
  try {
    const programs = await prisma.program.findMany({
      where: { isPublished: true },
      orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
    });
    // Public cards only need the supporter count (for "X of 10,000 members")
    const result = await withFigures(programs);
    res.json(result.map(({ figures, ...program }) => ({
      ...program,
      supporterCount: figures.supporterCount,
    })));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ── Admin ──

export const getManagedPrograms = async (req, res) => {
  try {
    const programs = await prisma.program.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }] });
    const result = await withFigures(programs);
    const general = { ...GENERAL_PROGRAM, figures: await generalFigures() };
    const all = [...result, general];
    const rate = await getUsdToUgxRate();
    const totalUsd = all.reduce((sum, p) => sum + p.figures.raisedUsd, 0);

    res.json({
      programs: result,
      general,
      summary: {
        raisedUsd: totalUsd,
        raisedUgx: totalUsd * rate,
        raisedThisMonthUsd: all.reduce((sum, p) => sum + convertAmount(p.figures.raisedThisMonth, p.currency, "USD", rate), 0),
        supporterCount: all.reduce((sum, p) => sum + p.figures.supporterCount, 0),
        activePrograms: result.filter((p) => p.isPublished).length,
        pendingCount: all.reduce((sum, p) => sum + p.figures.pendingCount, 0),
      },
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const getManagedProgram = async (req, res) => {
  try {
    const { id } = req.params;
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 15, 1), 100);
    const frequency = FREQUENCIES.includes(req.query.frequency) ? req.query.frequency : null;

    let program;
    let where;
    if (id === GENERAL_ID) {
      program = { ...GENERAL_PROGRAM, figures: await generalFigures() };
      where = { ...generalWhere };
    } else {
      const found = /^[0-9a-fA-F]{24}$/.test(id) ? await prisma.program.findUnique({ where: { id } }) : null;
      if (!found) {
        return res.status(404).json({ message: "Program not found" });
      }
      [program] = await withFigures([found]);
      where = { programId: found.id };
    }

    // Older payments have no frequency stored: treat recurring ones as monthly and the rest as one-off
    if (frequency === "once") where = { AND: [where, { type: "ONE_TIME" }] };
    if (frequency === "weekly") where = { AND: [where, { frequency: "weekly" }] };
    if (frequency === "monthly") where = { AND: [where, { type: "RECURRING" }, { NOT: { frequency: "weekly" } }] };

    const [payments, total] = await Promise.all([
      prisma.payment.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit }),
      prisma.payment.count({ where }),
    ]);

    res.json({
      ...program,
      usdToUgxRate: await getUsdToUgxRate(),
      payments,
      total,
      pages: Math.max(Math.ceil(total / limit), 1),
      currentPage: page,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const createProgram = async (req, res) => {
  try {
    const data = pickProgramData(req.body);
    if (!data.title || !(data.amount > 0)) {
      return res.status(400).json({ message: "A title and an amount greater than 0 are required" });
    }
    const program = await prisma.program.create({ data: { ...data, slug: await uniqueSlug(data.title) } });
    res.status(201).json(program);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const updateProgram = async (req, res) => {
  try {
    const { id } = req.params;
    const data = pickProgramData(req.body);
    if (data.amount !== undefined && !(data.amount > 0)) {
      return res.status(400).json({ message: "Amount must be greater than 0" });
    }
    if (data.title) data.slug = await uniqueSlug(data.title, id);
    res.json(await prisma.program.update({ where: { id }, data }));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const deleteProgram = async (req, res) => {
  try {
    const { id } = req.params;
    const paymentCount = await prisma.payment.count({ where: { programId: id } });
    if (paymentCount > 0) {
      return res.status(409).json({
        message: `This programme has ${paymentCount} payment(s). Hide it from the website instead so its records are kept.`,
      });
    }
    await prisma.program.delete({ where: { id } });
    res.json({ message: "Program deleted" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Cash / bank transfers to a programme (or to general donations)
export const addProgramContribution = async (req, res) => {
  try {
    const { id } = req.params;
    const program = id === GENERAL_ID ? null : await prisma.program.findUnique({ where: { id } });
    if (id !== GENERAL_ID && !program) {
      return res.status(404).json({ message: "Program not found" });
    }

    const { donorName = "", donorEmail, donorPhone, amount, paymentMethod, receivedAt, note } = req.body;
    const currency = String(req.body.currency || program?.currency || "USD").toUpperCase();
    const frequency = FREQUENCIES.includes(req.body.frequency) ? req.body.frequency : "once";
    if (!(parseFloat(amount) > 0)) {
      return res.status(400).json({ message: "Invalid amount" });
    }
    const [firstName, ...rest] = String(donorName).trim().split(/\s+/);

    const payment = await prisma.payment.create({
      data: {
        userId: req.user?.id || null,
        amount: parseFloat(amount),
        currency,
        status: "SUCCESS",
        type: frequency === "once" ? "ONE_TIME" : "RECURRING",
        frequency,
        tierTitle: program ? program.title : GENERAL_TITLE,
        donorFirstName: firstName || "Anonymous",
        donorLastName: rest.join(" "),
        donorEmail: donorEmail || null,
        donorPhone: donorPhone || null,
        orderTrackingId: `MANUAL-${uuidv4()}`,
        paymentMethod: paymentMethod || "Other",
        description: note || null,
        isManual: true,
        ...(program ? { programId: program.id } : {}),
        ...(receivedAt ? { createdAt: new Date(receivedAt) } : {}),
      },
    });
    res.status(201).json(payment);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const deleteProgramContribution = async (req, res) => {
  try {
    const { id, paymentId } = req.params;
    const payment = await prisma.payment.findUnique({ where: { id: paymentId } });
    const belongs = payment && (id === GENERAL_ID ? isGeneral(payment) : payment.programId === id);
    if (!belongs) {
      return res.status(404).json({ message: "Contribution not found" });
    }
    if (!payment.isManual) {
      return res.status(400).json({ message: "Only manually recorded contributions can be deleted" });
    }
    await prisma.payment.delete({ where: { id: paymentId } });
    res.json({ message: "Contribution deleted" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

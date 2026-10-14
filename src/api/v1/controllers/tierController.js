import prisma from "../../../utils/db.js";
import path from "path";
import fs from "fs";
import { fileURLToPath } from 'url';
import { withTierImpact, seedPaymentFilter, resolveDefaultTier, DEFAULT_TIER_KEY } from "../../../utils/tierImpact.js";
import { getUsdToUgxRate, convertAmount } from "../../../utils/currency.js";
import { cleanupUnusedPhotos } from "./photoController.js";
import { photoIdsIn } from "../../../utils/photoUsage.js";

// Impact-unit fields sent from the tier editor (FormData sends everything as strings)
const pickUnitFields = (body) => {
  const data = {};
  if (body.unitName !== undefined) data.unitName = String(body.unitName).trim() || null;
  if (body.unitCost !== undefined) data.unitCost = parseFloat(body.unitCost) > 0 ? parseFloat(body.unitCost) : null;
  if (body.openingUnits !== undefined) data.openingUnits = Math.max(parseInt(body.openingUnits) || 0, 0);
  return data;
};
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const createTier = async (req, res) => {
  try {
    const { title, amount, subtitle, hookQuote, description, customPayment, premiumTier, audioDescription } = req.body;
    
    // Process stringified booleans if sent via FormData
    const isCustomPayment = customPayment === 'true' || customPayment === true;
    const isPremiumTier = premiumTier === 'true' || premiumTier === true;
    
    let audioFileUrl = null;
    let audioFileName = null;

    if (req.file) {
      audioFileName = req.file.originalname;
      // Convert absolute path to a relative URL path to save in DB
      audioFileUrl = `/uploads/audio/${req.file.filename}`;
    }

    const newTier = await prisma.investmentTier.create({
      data: {
        title,
        amount: parseFloat(amount) || 0,
        subtitle,
        hookQuote,
        description,
        customPayment: isCustomPayment,
        premiumTier: isPremiumTier,
        audioDescription,
        audioFileUrl,
        audioFileName,
        ...pickUnitFields(req.body)
      }
    });

    const io = req.app.get('io');
    if (io) {
      io.emit("tiers_updated");
    }

    res.status(201).json(newTier);
  } catch (error) {
    console.error("Create Tier Error:", error);
    res.status(500).json({ message: "Failed to create investment tier" });
  }
};

export const getAllTiers = async (req, res) => {
  try {
    const tiers = await prisma.investmentTier.findMany({
      orderBy: {
        amount: 'asc' // Ordering by amount as requested
      }
    });
    res.status(200).json(tiers);
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch tiers" });
  }
};

export const updateTier = async (req, res) => {
  try {
    const { id } = req.params;
    const { title, amount, subtitle, hookQuote, description, customPayment, premiumTier, audioDescription, removeAudio } = req.body;
    
    const isCustomPayment = customPayment === 'true' || customPayment === true;
    const isPremiumTier = premiumTier === 'true' || premiumTier === true;

    // Fetch existing to handle file replacement/removal
    const existingTier = await prisma.investmentTier.findUnique({ where: { id } });
    if (!existingTier) {
      return res.status(404).json({ message: "Tier not found" });
    }

    let audioFileUrl = existingTier.audioFileUrl;
    let audioFileName = existingTier.audioFileName;

    // If new file uploaded, or requested to remove
    if (req.file) {
      // Delete old file if exists
      if (existingTier.audioFileUrl) {
        const oldFilePath = path.join(__dirname, "../../../../public", existingTier.audioFileUrl);
        if (fs.existsSync(oldFilePath)) {
          fs.unlinkSync(oldFilePath);
        }
      }
      audioFileName = req.file.originalname;
      audioFileUrl = `/uploads/audio/${req.file.filename}`;
    } else if (removeAudio === 'true') {
       if (existingTier.audioFileUrl) {
        const oldFilePath = path.join(__dirname, "../../../../public", existingTier.audioFileUrl);
        if (fs.existsSync(oldFilePath)) {
          fs.unlinkSync(oldFilePath);
        }
      }
      audioFileName = null;
      audioFileUrl = null;
    }

    const updatedTier = await prisma.investmentTier.update({
      where: { id },
      data: {
        title,
        amount: parseFloat(amount) || 0,
        subtitle,
        hookQuote,
        description,
        customPayment: isCustomPayment,
        premiumTier: isPremiumTier,
        audioDescription,
        audioFileUrl,
        audioFileName,
        ...pickUnitFields(req.body)
      }
    });

    const io = req.app.get('io');
    if (io) {
      io.emit("tiers_updated");
    }

    res.status(200).json(updatedTier);
  } catch (error) {
    console.error("Update Tier Error:", error);
    res.status(500).json({ message: "Failed to update investment tier" });
  }
};

export const deleteTier = async (req, res) => {
  try {
    const { id } = req.params;
    const existingTier = await prisma.investmentTier.findUnique({ where: { id } });
    if (!existingTier) {
      return res.status(404).json({ message: "Tier not found" });
    }

    // Delivery records are the tier's impact history; don't orphan them
    const deliveryCount = await prisma.tierDelivery.count({ where: { tierId: id } });
    if (deliveryCount > 0) {
      return res.status(409).json({
        message: `This tier has ${deliveryCount} delivery record(s). Delete those first, or keep the tier so its history stays intact.`,
      });
    }

    if (existingTier.audioFileUrl) {
      const oldFilePath = path.join(__dirname, "../../../../public", existingTier.audioFileUrl);
      if (fs.existsSync(oldFilePath)) {
        fs.unlinkSync(oldFilePath);
      }
    }

    await prisma.investmentTier.delete({ where: { id } });

    const io = req.app.get('io');
    if (io) {
      io.emit("tiers_updated");
    }

    res.status(200).json({ message: "Tier deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: "Failed to delete tier" });
  }
};

// ── Impact tracking (funded vs delivered units) ──

export const getTierImpact = async (req, res) => {
  try {
    const tiers = await prisma.investmentTier.findMany({ orderBy: { amount: "asc" } });
    res.json(await withTierImpact(tiers));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const getTierDeliveries = async (req, res) => {
  try {
    const tier = await prisma.investmentTier.findUnique({ where: { id: req.params.id } });
    if (!tier) {
      return res.status(404).json({ message: "Tier not found" });
    }
    const [withImpact] = await withTierImpact([tier]);
    const deliveries = await prisma.tierDelivery.findMany({
      where: { tierId: tier.id },
      orderBy: { date: "desc" },
      include: { facilitator: { select: { id: true, applicantName: true } } },
    });
    res.json({ ...withImpact, deliveries });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

const pickDeliveryData = (body) => {
  const data = {};
  if (body.date !== undefined) data.date = new Date(body.date);
  if (body.quantity !== undefined) data.quantity = parseInt(body.quantity);
  for (const field of ["parish", "region", "recipients", "note", "photo"]) {
    if (body[field] !== undefined) data[field] = String(body[field] || "").trim() || null;
  }
  if (body.facilitatorId !== undefined) {
    data.facilitatorId = /^[0-9a-fA-F]{24}$/.test(body.facilitatorId || "") ? body.facilitatorId : null;
  }
  return data;
};

const validateDelivery = (data) => {
  if (data.quantity !== undefined && !(data.quantity > 0)) return "Enter how many were delivered (at least 1)";
  if (data.date !== undefined && isNaN(data.date)) return "Invalid date";
  return null;
};

export const addTierDelivery = async (req, res) => {
  try {
    const tier = await prisma.investmentTier.findUnique({ where: { id: req.params.id } });
    if (!tier) {
      return res.status(404).json({ message: "Tier not found" });
    }
    const data = { date: new Date(), ...pickDeliveryData(req.body) };
    const error = validateDelivery({ quantity: 0, ...data });
    if (error) {
      return res.status(400).json({ message: error });
    }
    const delivery = await prisma.tierDelivery.create({
      data: { ...data, tierId: tier.id, createdBy: req.user?.id || null },
    });
    res.status(201).json(delivery);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const updateTierDelivery = async (req, res) => {
  try {
    const { id, deliveryId } = req.params;
    const delivery = await prisma.tierDelivery.findUnique({ where: { id: deliveryId } });
    if (!delivery || delivery.tierId !== id) {
      return res.status(404).json({ message: "Delivery record not found" });
    }
    const data = pickDeliveryData(req.body);
    const error = validateDelivery(data);
    if (error) {
      return res.status(400).json({ message: error });
    }
    const updated = await prisma.tierDelivery.update({ where: { id: deliveryId }, data });
    if (delivery.photo !== updated.photo) await cleanupUnusedPhotos(photoIdsIn(delivery.photo));
    res.json(updated);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const deleteTierDelivery = async (req, res) => {
  try {
    const { id, deliveryId } = req.params;
    const delivery = await prisma.tierDelivery.findUnique({ where: { id: deliveryId } });
    if (!delivery || delivery.tierId !== id) {
      return res.status(404).json({ message: "Delivery record not found" });
    }
    await prisma.tierDelivery.delete({ where: { id: deliveryId } });
    await cleanupUnusedPhotos(photoIdsIn(delivery.photo));
    res.json({ message: "Delivery record deleted" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Money-in figures for the Seed-a-Cooperative page
export const getSeedOverview = async (req, res) => {
  try {
    const rate = await getUsdToUgxRate();
    const seed = await seedPaymentFilter();
    const payments = (await prisma.payment.findMany({
      where: { status: { in: ["SUCCESS", "PENDING"] }, ...seed.where },
      select: {
        status: true, amount: true, currency: true, type: true, tierId: true, tierTitle: true, projectId: true,
        donorEmail: true, donorFirstName: true, donorLastName: true,
      },
    })).filter(seed.matches);

    const settled = payments.filter((p) => p.status === "SUCCESS");
    const donorKey = (p) => (p.donorEmail || `${p.donorFirstName} ${p.donorLastName}`).toLowerCase();
    const receivedUsd = settled.reduce((sum, p) => sum + convertAmount(p.amount, p.currency, "USD", rate), 0);

    res.json({
      receivedUsd,
      receivedUgx: receivedUsd * rate,
      donationCount: settled.length,
      donorCount: new Set(settled.map(donorKey)).size,
      monthlySupporters: new Set(settled.filter((p) => p.type === "RECURRING").map(donorKey)).size,
      pendingCount: payments.length - settled.length,
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Every delivery across tiers, newest first
export const getAllDeliveries = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 10, 1), 100);
    const where = req.query.tierId ? { tierId: req.query.tierId } : {};

    const [deliveries, total] = await Promise.all([
      prisma.tierDelivery.findMany({
        where,
        orderBy: [{ date: "desc" }, { createdAt: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
        include: {
          tier: { select: { id: true, title: true, unitName: true } },
          facilitator: { select: { id: true, applicantName: true } },
        },
      }),
      prisma.tierDelivery.count({ where }),
    ]);
    res.json({ deliveries, total, pages: Math.max(Math.ceil(total / limit), 1), currentPage: page });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ── Default tier for general "Empower A Mother Today" donations ──

export const getDefaultTier = async (req, res) => {
  try {
    res.json(await resolveDefaultTier());
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// tierId: a tier to send general donations to, or null to go back to automatic (The First Threads)
export const setDefaultTier = async (req, res) => {
  try {
    const { tierId } = req.body;
    if (tierId) {
      const tier = /^[0-9a-fA-F]{24}$/.test(tierId) ? await prisma.investmentTier.findUnique({ where: { id: tierId } }) : null;
      if (!tier) {
        return res.status(404).json({ message: "Tier not found" });
      }
      await prisma.systemMetric.upsert({
        where: { key: DEFAULT_TIER_KEY },
        update: { value: tier.id },
        create: { key: DEFAULT_TIER_KEY, value: tier.id },
      });
    } else {
      await prisma.systemMetric.deleteMany({ where: { key: DEFAULT_TIER_KEY } });
    }
    req.app.get("io")?.emit("tiers_updated");
    res.json(await resolveDefaultTier());
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

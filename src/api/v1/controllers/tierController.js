import { PrismaClient } from "@prisma/client";
import path from "path";
import fs from "fs";
import { fileURLToPath } from 'url';

const prisma = new PrismaClient();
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
        audioFileName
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
        audioFileName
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

import express from "express";
import {
  createTier, getAllTiers, updateTier, deleteTier,
  getTierImpact, getTierDeliveries, addTierDelivery, updateTierDelivery, deleteTierDelivery,
  getSeedOverview, getAllDeliveries, getDefaultTier, setDefaultTier,
} from "../controllers/tierController.js";
import { protect, adminOnly } from "../middleware/authMiddleware.js";
import uploadAudio from "../../../utils/multerConfig.js";

const router = express.Router();

router.get("/", getAllTiers);
router.get("/default", getDefaultTier);
router.put("/default", protect, adminOnly, setDefaultTier);
router.get("/impact", protect, adminOnly, getTierImpact);
router.get("/overview", protect, adminOnly, getSeedOverview);
router.get("/deliveries", protect, adminOnly, getAllDeliveries);
router.post("/", protect, adminOnly, uploadAudio.single("audioFile"), createTier);
router.put("/:id", protect, adminOnly, uploadAudio.single("audioFile"), updateTier);
router.delete("/:id", protect, adminOnly, deleteTier);

router.get("/:id/deliveries", protect, adminOnly, getTierDeliveries);
router.post("/:id/deliveries", protect, adminOnly, addTierDelivery);
router.patch("/:id/deliveries/:deliveryId", protect, adminOnly, updateTierDelivery);
router.delete("/:id/deliveries/:deliveryId", protect, adminOnly, deleteTierDelivery);

export default router;

import express from "express";
import { createTier, getAllTiers, updateTier, deleteTier } from "../controllers/tierController.js";
import uploadAudio from "../../../utils/multerConfig.js";

const router = express.Router();

router.get("/", getAllTiers);
router.post("/", uploadAudio.single("audioFile"), createTier);
router.put("/:id", uploadAudio.single("audioFile"), updateTier);
router.delete("/:id", deleteTier);

export default router;

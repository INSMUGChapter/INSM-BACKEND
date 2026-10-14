import express from "express";
import { getDashboardStats, getExecutiveSummary } from "../controllers/dashboardController.js";
import { protect, adminOnly } from "../middleware/authMiddleware.js";

const router = express.Router();

router.get("/stats", protect, adminOnly, getDashboardStats);
router.get("/executive", protect, adminOnly, getExecutiveSummary);

export default router;

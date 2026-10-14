import express from "express";
import { getDashboardMetrics, updateMetric } from "../controllers/metricController.js";
import { protect, adminOnly } from "../middleware/authMiddleware.js";

const router = express.Router();

router.get("/", protect, adminOnly, getDashboardMetrics);
router.patch("/:key", protect, adminOnly, updateMetric);

export default router;

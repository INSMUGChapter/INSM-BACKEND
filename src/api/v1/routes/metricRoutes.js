import express from "express";
import { getDashboardMetrics, updateMetric } from "../controllers/metricController.js";

const router = express.Router();

router.get("/", getDashboardMetrics);
router.patch("/:key", updateMetric);

export default router;

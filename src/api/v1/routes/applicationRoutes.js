import express from "express";
import { getApplications, createApplication, updateApplicationStatus } from "../controllers/applicationController.js";

import { protect, adminOnly } from "../middleware/authMiddleware.js";

const router = express.Router();

router.get("/", protect, adminOnly, getApplications);
router.post("/", createApplication);
router.patch("/:id/status", protect, adminOnly, updateApplicationStatus);

export default router;

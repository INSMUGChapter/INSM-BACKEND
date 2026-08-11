import express from "express";
import { getApplications, createApplication, updateApplicationStatus } from "../controllers/applicationController.js";

const router = express.Router();

router.get("/", getApplications);
router.post("/", createApplication);
router.patch("/:id/status", updateApplicationStatus);

export default router;

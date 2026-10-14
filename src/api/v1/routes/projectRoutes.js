import express from "express";
import {
  getPublishedProjects, getPublishedProject, getManagedProjects, getManagedProject,
  createProject, updateProject, deleteProject, addContribution, deleteContribution,
  addImpactEntry, updateImpactEntry, deleteImpactEntry, getExchangeRate, updateExchangeRate,
} from "../controllers/projectController.js";
import { protect, adminOnly } from "../middleware/authMiddleware.js";

const router = express.Router();

// Admin (registered before /:idOrSlug so "manage" isn't read as a slug)
router.get("/manage", protect, adminOnly, getManagedProjects);
router.get("/manage/exchange-rate", protect, adminOnly, getExchangeRate);
router.put("/manage/exchange-rate", protect, adminOnly, updateExchangeRate);
router.get("/manage/:id", protect, adminOnly, getManagedProject);
router.post("/", protect, adminOnly, createProject);
router.patch("/:id", protect, adminOnly, updateProject);
router.delete("/:id", protect, adminOnly, deleteProject);
router.post("/:id/contributions", protect, adminOnly, addContribution);
router.delete("/:id/contributions/:paymentId", protect, adminOnly, deleteContribution);
router.post("/:id/impact", protect, adminOnly, addImpactEntry);
router.patch("/:id/impact/:entryId", protect, adminOnly, updateImpactEntry);
router.delete("/:id/impact/:entryId", protect, adminOnly, deleteImpactEntry);

// Public
router.get("/exchange-rate", getExchangeRate);
router.get("/", getPublishedProjects);
router.get("/:idOrSlug", getPublishedProject);

export default router;

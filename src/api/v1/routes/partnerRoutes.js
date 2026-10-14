import express from "express";
import {
  getPartnerMe, getPartnerDashboard, listMothers, getMother, createMother, updateMother,
  listTrackedTiers, listReports, createReport, deleteReport, listTasks, updateTask,
  listSupport, createSupport, updateSupport, listAnnouncements,
} from "../controllers/partnerController.js";
import { protect, partnerOnly } from "../middleware/authMiddleware.js";

// Partner Terminal (Community Equippers and Technical Mentors)
const router = express.Router();

router.use(protect, partnerOnly);
router.get("/me", getPartnerMe);
router.get("/dashboard", getPartnerDashboard);

router.get("/mothers", listMothers);
router.post("/mothers", createMother);
router.get("/mothers/:id", getMother);
router.patch("/mothers/:id", updateMother);

router.get("/tiers", listTrackedTiers);
router.get("/reports", listReports);
router.post("/reports", createReport);
router.delete("/reports/:id", deleteReport);

router.get("/tasks", listTasks);
router.patch("/tasks/:id", updateTask);

router.get("/support", listSupport);
router.post("/support", createSupport);
router.patch("/support/:id", updateSupport);

router.get("/announcements", listAnnouncements);

export default router;

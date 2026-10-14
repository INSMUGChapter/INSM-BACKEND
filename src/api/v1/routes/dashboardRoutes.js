import express from "express";
import {
  getDashboardStats, getExecutiveSummary, getNotifications, markNotificationsSeen,
  getSetupChecklist, getHelpContact, setHelpContact,
} from "../controllers/dashboardController.js";
import { protect, adminOnly } from "../middleware/authMiddleware.js";

const router = express.Router();

router.get("/stats", protect, adminOnly, getDashboardStats);
router.get("/executive", protect, adminOnly, getExecutiveSummary);
router.get("/notifications", protect, adminOnly, getNotifications);
router.post("/notifications/seen", protect, adminOnly, markNotificationsSeen);
router.get("/setup", protect, adminOnly, getSetupChecklist);
router.get("/help-contact", protect, adminOnly, getHelpContact);
router.put("/help-contact", protect, adminOnly, setHelpContact);

export default router;

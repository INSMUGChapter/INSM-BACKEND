import express from "express";
import {
  listFieldReports, approveFieldReport, rejectFieldReport, listSupportRequests, updateSupportRequest,
  listAllAnnouncements, createAnnouncement, updateAnnouncement, deleteAnnouncement, listAllMothers,
} from "../controllers/fieldController.js";
import { protect, adminOnly } from "../middleware/authMiddleware.js";

// HQ oversight of Partner Terminal activity
const router = express.Router();

router.use(protect, adminOnly);
router.get("/reports", listFieldReports);
router.post("/reports/:id/approve", approveFieldReport);
router.post("/reports/:id/reject", rejectFieldReport);

router.get("/support", listSupportRequests);
router.patch("/support/:id", updateSupportRequest);

router.get("/announcements", listAllAnnouncements);
router.post("/announcements", createAnnouncement);
router.patch("/announcements/:id", updateAnnouncement);
router.delete("/announcements/:id", deleteAnnouncement);

router.get("/mothers", listAllMothers);

export default router;

import express from "express";
import {
  getPublishedPrograms, getManagedPrograms, getManagedProgram, createProgram, updateProgram, deleteProgram,
  addProgramContribution, deleteProgramContribution,
} from "../controllers/programController.js";
import { protect, adminOnly } from "../middleware/authMiddleware.js";

const router = express.Router();

router.get("/", getPublishedPrograms);
router.get("/manage", protect, adminOnly, getManagedPrograms);
router.get("/manage/:id", protect, adminOnly, getManagedProgram);
router.post("/", protect, adminOnly, createProgram);
router.patch("/:id", protect, adminOnly, updateProgram);
router.delete("/:id", protect, adminOnly, deleteProgram);
router.post("/:id/contributions", protect, adminOnly, addProgramContribution);
router.delete("/:id/contributions/:paymentId", protect, adminOnly, deleteProgramContribution);

export default router;

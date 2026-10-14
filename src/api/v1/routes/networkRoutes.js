import express from "express";
import {
  getNetwork, getMember, updateMember, addNote, deleteNote, inviteMember, removeAccess,
} from "../controllers/networkController.js";
import { protect, adminOnly } from "../middleware/authMiddleware.js";

const router = express.Router();

router.use(protect, adminOnly);
router.get("/", getNetwork);
router.get("/:id", getMember);
router.patch("/:id", updateMember);
router.post("/:id/notes", addNote);
router.delete("/:id/notes/:noteId", deleteNote);
router.post("/:id/invite", inviteMember);
router.delete("/:id/access", removeAccess);

export default router;

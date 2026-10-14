import express from "express";
import { getNetwork, getMember, updateMember, addNote, deleteNote } from "../controllers/networkController.js";
import { protect, adminOnly } from "../middleware/authMiddleware.js";

const router = express.Router();

router.use(protect, adminOnly);
router.get("/", getNetwork);
router.get("/:id", getMember);
router.patch("/:id", updateMember);
router.post("/:id/notes", addNote);
router.delete("/:id/notes/:noteId", deleteNote);

export default router;

import express from "express";
import {
  signup, login, getMe, registerSuperAdmin, updateMe, changePassword, getAdmins, createAdmin, removeAdmin,
} from "../controllers/authController.js";
import { protect, adminOnly } from "../middleware/authMiddleware.js";

const router = express.Router();

router.post("/signup", signup);
router.post("/login", login);
router.post("/register-superadmin", registerSuperAdmin);
router.get("/me", protect, getMe);
router.patch("/me", protect, updateMe);
router.put("/me/password", protect, changePassword);

router.get("/admins", protect, adminOnly, getAdmins);
router.post("/admins", protect, adminOnly, createAdmin);
router.delete("/admins/:id", protect, adminOnly, removeAdmin);

export default router;

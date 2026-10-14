import prisma from "../../../utils/db.js";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { cleanupUnusedPhotos } from "./photoController.js";
import { photoIdsIn } from "../../../utils/photoUsage.js";

const PROFILE_SELECT = {
  id: true, email: true, name: true, role: true, phone: true, jobTitle: true, avatar: true, createdAt: true,
  mustChangePassword: true, applicationId: true,
};

// Emails are matched case-insensitively (accounts may have been saved with different casing)
const findByEmail = (email) =>
  prisma.user.findFirst({ where: { email: { equals: String(email || "").trim(), mode: "insensitive" } } });

const MIN_PASSWORD_LENGTH = 8;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const generateToken = (id, role) => {
  return jwt.sign({ id, role }, process.env.JWT_SECRET, {
    expiresIn: "30d",
  });
};

export const registerSuperAdmin = async (req, res) => {
  try {
    // Check if any ADMIN exists
    const existingAdmin = await prisma.user.findFirst({
      where: { role: "ADMIN" },
    });

    if (existingAdmin) {
      return res.status(403).json({ message: "Administrator already exists" });
    }

    const { name, email, password } = req.body;

    const hashedPassword = await bcrypt.hash(password, 10);
    const superAdmin = await prisma.user.create({
      data: {
        name,
        email,
        password: hashedPassword,
        role: "ADMIN",
      },
    });

    res.status(201).json({
      message: "Administrator registered successfully",
      user: {
        id: superAdmin.id,
        name: superAdmin.name,
        email: superAdmin.email,
        role: superAdmin.role,
      },
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Accounts are by invitation only: admins are added in Settings → Team, and equippers / mentors
// are invited from the Equippers Network. Open self-sign-up let anyone into the partner area.
export const signup = async (req, res) => {
  res.status(403).json({ message: "Accounts are by invitation only. Please contact INSM headquarters." });
};

export const login = async (req, res) => {
  const { email, password } = req.body;

  try {
    const user = await findByEmail(email);
    if (user && (await bcrypt.compare(password, user.password))) {
      // Partner Terminal logins only work while the network member is approved and active
      if (["EQUIPPER", "MENTOR"].includes(user.role)) {
        const member = user.applicationId
          ? await prisma.application.findUnique({ where: { id: user.applicationId } })
          : null;
        if (!member || member.status !== "APPROVED" || member.memberStatus !== "ACTIVE") {
          return res.status(403).json({ message: "Your Partner Terminal access is paused. Please contact INSM headquarters." });
        }
      }
      await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
      res.json({
        ...Object.fromEntries(Object.keys(PROFILE_SELECT).map((key) => [key, user[key] ?? null])),
        token: generateToken(user.id, user.role),
      });
    } else {
      res.status(401).json({ message: "Invalid email or password" });
    }
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const getMe = async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.id },
      select: PROFILE_SELECT,
    });
    res.json(user);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const updateMe = async (req, res) => {
  try {
    const current = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!current) {
      return res.status(404).json({ message: "User not found" });
    }

    const data = {};
    for (const field of ["name", "phone", "jobTitle", "avatar"]) {
      if (req.body[field] !== undefined) data[field] = String(req.body[field] || "").trim() || null;
    }
    if (req.body.email !== undefined) {
      const email = String(req.body.email).trim().toLowerCase();
      if (!EMAIL_PATTERN.test(email)) {
        return res.status(400).json({ message: "Enter a valid email address" });
      }
      const taken = await findByEmail(email);
      if (taken && taken.id !== current.id) {
        return res.status(400).json({ message: "That email is already used by another account" });
      }
      data.email = email;
    }

    const user = await prisma.user.update({ where: { id: current.id }, data, select: PROFILE_SELECT });

    // Replaced profile photo is no longer needed
    if (data.avatar !== undefined && current.avatar !== user.avatar) {
      await cleanupUnusedPhotos(photoIdsIn(current.avatar));
    }
    res.json(user);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    if (!user || !(await bcrypt.compare(currentPassword || "", user.password))) {
      return res.status(400).json({ message: "Current password is incorrect" });
    }
    if (!newPassword || newPassword.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({ message: `New password must be at least ${MIN_PASSWORD_LENGTH} characters` });
    }
    if (await bcrypt.compare(newPassword, user.password)) {
      return res.status(400).json({ message: "Choose a password different from your current one" });
    }
    await prisma.user.update({
      where: { id: user.id },
      data: { password: await bcrypt.hash(newPassword, 10), mustChangePassword: false },
    });
    res.json({ message: "Password updated" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ── Admin team ──

export const getAdmins = async (req, res) => {
  try {
    const admins = await prisma.user.findMany({
      where: { role: "ADMIN" },
      select: PROFILE_SELECT,
      orderBy: { createdAt: "asc" },
    });
    res.json(admins);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const createAdmin = async (req, res) => {
  try {
    const { name, password } = req.body;
    const email = String(req.body.email || "").trim().toLowerCase();
    if (!name?.trim() || !EMAIL_PATTERN.test(email)) {
      return res.status(400).json({ message: "Name and a valid email are required" });
    }
    if (!password || password.length < MIN_PASSWORD_LENGTH) {
      return res.status(400).json({ message: `Temporary password must be at least ${MIN_PASSWORD_LENGTH} characters` });
    }
    if (await findByEmail(email)) {
      return res.status(400).json({ message: "An account with that email already exists" });
    }

    const admin = await prisma.user.create({
      data: {
        name: name.trim(),
        email,
        password: await bcrypt.hash(password, 10),
        jobTitle: req.body.jobTitle?.trim() || null,
        role: "ADMIN",
      },
      select: PROFILE_SELECT,
    });
    res.status(201).json(admin);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Revokes admin access (the account is kept, demoted to PARTNER, so its records stay linked)
export const removeAdmin = async (req, res) => {
  try {
    const { id } = req.params;
    if (id === req.user.id) {
      return res.status(400).json({ message: "You can't remove your own admin access" });
    }
    const admin = await prisma.user.findUnique({ where: { id } });
    if (!admin || admin.role !== "ADMIN") {
      return res.status(404).json({ message: "Administrator not found" });
    }
    if ((await prisma.user.count({ where: { role: "ADMIN" } })) <= 1) {
      return res.status(400).json({ message: "There must always be at least one administrator" });
    }
    await prisma.user.update({ where: { id }, data: { role: "PARTNER" } });
    res.json({ message: "Admin access removed" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

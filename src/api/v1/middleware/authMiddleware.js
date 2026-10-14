import jwt from "jsonwebtoken";

export const protect = async (req, res, next) => {
  let token;

  if (
    req.headers.authorization &&
    req.headers.authorization.startsWith("Bearer")
  ) {
    try {
      token = req.headers.authorization.split(" ")[1];
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      req.user = decoded;
      next();
    } catch (error) {
      res.status(401).json({ message: "Not authorized, token failed" });
    }
  }

  if (!token) {
    res.status(401).json({ message: "Not authorized, no token" });
  }
};

export const adminOnly = (req, res, next) => {
  if (req.user && req.user.role === "ADMIN") {
    next();
  } else {
    res.status(403).json({ message: "Access denied, admin only" });
  }
};

// Partner Terminal: an invited Community Equipper or Technical Mentor whose network membership is
// still approved and active. Checked on every request so pausing a member cuts access immediately.
export const partnerOnly = async (req, res, next) => {
  try {
    if (!req.user || !["EQUIPPER", "MENTOR"].includes(req.user.role)) {
      return res.status(403).json({ message: "Partner Terminal access only" });
    }
    const { default: prisma } = await import("../../../utils/db.js");
    const account = await prisma.user.findUnique({
      where: { id: req.user.id },
      include: { application: true },
    });
    const member = account?.application;
    if (!member || member.status !== "APPROVED" || member.memberStatus !== "ACTIVE") {
      return res.status(403).json({ message: "Your Partner Terminal access is paused. Please contact INSM headquarters." });
    }
    req.account = account;
    req.member = member;
    next();
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

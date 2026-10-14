import express from "express";
import { getArticles, getArticle, createArticle, updateArticle, deleteArticle, getArticleImages, incrementView, incrementRead } from "../controllers/articleController.js";
import { protect, adminOnly } from "../middleware/authMiddleware.js";

const router = express.Router();

router.get("/", getArticles);
router.get("/:id", getArticle);
router.get("/:id/images", protect, adminOnly, getArticleImages);
router.post("/", protect, adminOnly, createArticle);
router.patch("/:id", protect, adminOnly, updateArticle);
router.patch("/:id/view", incrementView);
router.patch("/:id/read", incrementRead);
router.delete("/:id", protect, adminOnly, deleteArticle);

export default router;

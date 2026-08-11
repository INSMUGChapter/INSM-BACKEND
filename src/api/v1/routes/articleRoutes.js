import express from "express";
import { getArticles, getArticle, createArticle, updateArticle, deleteArticle, incrementView, incrementRead } from "../controllers/articleController.js";

const router = express.Router();

router.get("/", getArticles);
router.get("/:id", getArticle);
router.post("/", createArticle);
router.patch("/:id", updateArticle);
router.patch("/:id/view", incrementView);
router.patch("/:id/read", incrementRead);
router.delete("/:id", deleteArticle);

export default router;

import prisma from "../../../utils/db.js";

export const getArticles = async (req, res) => {
  try {
    const { status } = req.query;
    const where = status ? { status } : {};

    const articles = await prisma.article.findMany({
      where,
      orderBy: { createdAt: "desc" },
    });
    res.json(articles);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const getArticle = async (req, res) => {
  try {
    const { id } = req.params;
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(id);
    const article = await prisma.article.findFirst({
      where: isObjectId ? { id } : { slug: id }
    });
    if (!article) {
      return res.status(404).json({ message: "Article not found" });
    }
    res.json(article);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const createArticle = async (req, res) => {
  try {
    const { title, slug, excerpt, content, coverImageId, status, authorId } = req.body;
    const article = await prisma.article.create({
      data: { title, slug, excerpt, content, coverImageId, status, authorId },
    });
    
    // Emit socket event if published
    if (status === "PUBLISHED") {
      req.app.get("io")?.emit("new_article_published", article);
    }
    
    res.status(201).json(article);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const updateArticle = async (req, res) => {
  try {
    const { id } = req.params;
    const data = req.body;
    const article = await prisma.article.update({
      where: { id },
      data,
    });
    
    req.app.get("io")?.emit("article_updated", article);
    
    res.json(article);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const deleteArticle = async (req, res) => {
  try {
    const { id } = req.params;
    await prisma.article.delete({ where: { id } });
    
    req.app.get("io")?.emit("article_deleted", { id });
    
    res.json({ message: "Article deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const incrementView = async (req, res) => {
  try {
    const { id } = req.params;
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(id);
    const article = await prisma.article.updateMany({
      where: isObjectId ? { id } : { slug: id },
      data: { views: { increment: 1 } },
    });
    res.json({ message: "View incremented", views: article.views });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const incrementRead = async (req, res) => {
  try {
    const { id } = req.params;
    const isObjectId = /^[0-9a-fA-F]{24}$/.test(id);
    const article = await prisma.article.updateMany({
      where: isObjectId ? { id } : { slug: id },
      data: { reads: { increment: 1 } },
    });
    res.json({ message: "Read incremented", reads: article.reads });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

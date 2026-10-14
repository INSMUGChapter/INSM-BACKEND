import prisma from "../../../utils/db.js";
import { removePhoto } from "./photoController.js";

// Cover image + inline images (embedded as .../photos/<id>/view in the content)
const extractImageIds = (article) => {
  const ids = new Set();
  if (article.coverImageId) ids.add(article.coverImageId);
  const matches = (article.content || "").matchAll(/\/photos\/([0-9a-fA-F]{24})\/view/g);
  for (const match of matches) ids.add(match[1]);
  return [...ids];
};

// Photos attached to an article, flagging any that other articles also use
const getAttachedImages = async (article) => {
  const imageIds = extractImageIds(article);
  if (imageIds.length === 0) return [];

  const photos = await prisma.photo.findMany({
    where: { id: { in: imageIds } },
    select: { id: true, name: true, caption: true },
  });

  const otherArticles = await prisma.article.findMany({
    where: { id: { not: article.id } },
    select: { title: true, coverImageId: true, content: true },
  });

  return photos.map((photo) => ({
    ...photo,
    isCover: photo.id === article.coverImageId,
    usedBy: otherArticles
      .filter((other) => extractImageIds(other).includes(photo.id))
      .map((other) => other.title),
  }));
};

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

export const getArticleImages = async (req, res) => {
  try {
    const article = await prisma.article.findUnique({ where: { id: req.params.id } });
    if (!article) {
      return res.status(404).json({ message: "Article not found" });
    }
    res.json(await getAttachedImages(article));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const deleteArticle = async (req, res) => {
  try {
    const { id } = req.params;
    const deleteImages = req.query.deleteImages === "true";

    const article = await prisma.article.findUnique({ where: { id } });
    if (!article) {
      return res.status(404).json({ message: "Article not found" });
    }

    // Work out which images to remove before the article is gone; never touch ones other articles use
    const imagesToRemove = deleteImages
      ? (await getAttachedImages(article)).filter((image) => image.usedBy.length === 0)
      : [];

    await prisma.article.delete({ where: { id } });

    let imagesDeleted = 0;
    for (const image of imagesToRemove) {
      try {
        await removePhoto(image);
        imagesDeleted++;
      } catch (err) {
        console.warn(`Could not delete image ${image.id}:`, err.message);
      }
    }

    req.app.get("io")?.emit("article_deleted", { id });

    res.json({ message: "Article deleted successfully", imagesDeleted, imagesFailed: imagesToRemove.length - imagesDeleted });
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

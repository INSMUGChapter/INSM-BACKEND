import prisma from "../../../utils/db.js";
import { removePhoto, cleanupUnusedPhotos } from "./photoController.js";
import { articlePhotoIds, getPhotoUsage } from "../../../utils/photoUsage.js";

// Photos attached to an article, flagging any that are also used elsewhere (other blogs, projects, albums)
const getAttachedImages = async (article) => {
  const imageIds = articlePhotoIds(article);
  if (imageIds.length === 0) return [];

  const [photos, usage] = await Promise.all([
    prisma.photo.findMany({
      where: { id: { in: imageIds } },
      select: { id: true, name: true, caption: true, album: { select: { name: true } } },
    }),
    getPhotoUsage(),
  ]);

  return photos.map(({ album, ...photo }) => {
    const elsewhere = (usage.get(photo.id) || [])
      .filter((use) => !(use.type === "blog" && use.id === article.id))
      .map((use) => (use.type === "blog" ? use.title : `Project: ${use.title}`));
    return {
      ...photo,
      isCover: photo.id === article.coverImageId,
      usedBy: [...new Set(elsewhere), ...(album ? [`Album: ${album.name}`] : [])],
    };
  });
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
    const before = await prisma.article.findUnique({ where: { id } });
    const article = await prisma.article.update({
      where: { id },
      data,
    });

    // Images removed from the blog in this edit are deleted unless used elsewhere
    if (before) {
      const kept = new Set(articlePhotoIds(article));
      await cleanupUnusedPhotos(articlePhotoIds(before).filter((photoId) => !kept.has(photoId)));
    }
    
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
    const removableIds = deleteImages
      ? (await getAttachedImages(article)).filter((image) => image.usedBy.length === 0).map((image) => image.id)
      : [];
    // Full records are needed so removePhoto can also delete the stored file
    const imagesToRemove = removableIds.length ? await prisma.photo.findMany({ where: { id: { in: removableIds } } }) : [];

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

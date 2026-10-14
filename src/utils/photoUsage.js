import prisma from "./db.js";

const PHOTO_URL_PATTERN = /\/photos\/([0-9a-fA-F]{24})\/view/g;

// Photo ids referenced in a URL or HTML string (uploaded images are served at /photos/<id>/view)
export const photoIdsIn = (text) => [...String(text || "").matchAll(PHOTO_URL_PATTERN)].map((m) => m[1]);

export const articlePhotoIds = (article) =>
  [...new Set([article.coverImageId, ...photoIdsIn(article.content)].filter(Boolean))];

export const projectPhotoIds = (project) =>
  [...new Set([project.coverImage, project.storyImage, ...(project.galleryImages || [])].flatMap(photoIdsIn))];

// Where every uploaded photo is used: Map<photoId, [{ type, id, title, where }]>
export const getPhotoUsage = async () => {
  const [articles, projects, impactEntries, users, deliveries] = await Promise.all([
    prisma.article.findMany({ select: { id: true, title: true, coverImageId: true, content: true } }),
    prisma.project.findMany({ select: { id: true, title: true, coverImage: true, storyImage: true, galleryImages: true } }),
    prisma.impactEntry.findMany({ select: { id: true, title: true, photo: true, projectId: true } }),
    prisma.user.findMany({ where: { avatar: { not: null } }, select: { id: true, name: true, email: true, avatar: true } }),
    prisma.tierDelivery.findMany({ select: { id: true, photo: true, tierId: true, tier: { select: { title: true } } } }),
  ]);

  const usage = new Map();
  const add = (photoId, use) => {
    if (!usage.has(photoId)) usage.set(photoId, []);
    usage.get(photoId).push(use);
  };

  for (const article of articles) {
    if (article.coverImageId) add(article.coverImageId, { type: "blog", id: article.id, title: article.title, where: "cover" });
    for (const photoId of new Set(photoIdsIn(article.content))) {
      add(photoId, { type: "blog", id: article.id, title: article.title, where: "content" });
    }
  }

  const projectTitles = new Map(projects.map((p) => [p.id, p.title]));
  for (const project of projects) {
    const slots = [
      ["cover", [project.coverImage]],
      ["story image", [project.storyImage]],
      ["gallery", project.galleryImages || []],
    ];
    for (const [where, urls] of slots) {
      for (const photoId of new Set(urls.flatMap(photoIdsIn))) {
        add(photoId, { type: "project", id: project.id, title: project.title, where });
      }
    }
  }

  for (const entry of impactEntries) {
    for (const photoId of photoIdsIn(entry.photo)) {
      add(photoId, { type: "project", id: entry.projectId, title: projectTitles.get(entry.projectId), where: `update: ${entry.title}` });
    }
  }

  for (const user of users) {
    for (const photoId of photoIdsIn(user.avatar)) {
      add(photoId, { type: "profile", id: user.id, title: user.name || user.email, where: "profile photo" });
    }
  }

  for (const delivery of deliveries) {
    for (const photoId of photoIdsIn(delivery.photo)) {
      add(photoId, { type: "seed", id: delivery.tierId, title: delivery.tier?.title, where: "delivery record" });
    }
  }

  return usage;
};

// One-off: copies the hardcoded projects from client/src/data/projects.json into the database.
// Safe to re-run: projects already imported (matched by legacyId) are skipped.
// Usage (from server/): node --env-file=.env prisma/seedProjects.js
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import prisma from "../src/utils/db.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const jsonPath = path.join(__dirname, "../../client/src/data/projects.json");

const STATUS_MAP = { "Upcoming": "UPCOMING", "Fully Funded": "FULLY_FUNDED", "Completed": "COMPLETED" };

const slugify = (text) => text.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const parseMoney = (text) => parseFloat(String(text || "0").replace(/[^0-9.]/g, "")) || 0;

const projects = JSON.parse(fs.readFileSync(jsonPath, "utf8"));
let created = 0;

for (const p of projects) {
  const existing = await prisma.project.findFirst({ where: { legacyId: p.id } });
  if (existing) {
    console.log(`skip  #${p.id} ${p.title} (already imported)`);
    continue;
  }

  await prisma.project.create({
    data: {
      legacyId: p.id,
      slug: slugify(p.title),
      title: p.title,
      description: p.description,
      category: p.category,
      subcategory: p.subcategory,
      status: STATUS_MAP[p.status] || "UPCOMING",
      location: p.location || null,
      story: p.story || null,
      extendedStory: p.extendedStory || null,
      coverImage: p.image || null,
      storyImage: p.storyImage || null,
      galleryImages: p.galleryImages || [],
      mothersEmpowered: p.stats?.mothersEmpowered || 0,
      saccosFunded: p.stats?.saccosFunded || 0,
      capitalDeployed: p.stats?.capitalDeployed || null,
      currency: "USD",
      openingBalance: parseMoney(p.capitalRaised), // e.g. "$ 21,400" -> 21400
      isPublished: true,
      createdAt: p.createdAt ? new Date(p.createdAt) : undefined,
    },
  });
  created++;
  console.log(`added #${p.id} ${p.title} (opening balance $${parseMoney(p.capitalRaised).toLocaleString()})`);
}

console.log(`\nDone: ${created} project(s) imported.`);
await prisma.$disconnect();

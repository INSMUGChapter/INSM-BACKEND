// One-off: creates The 1k Club as the first giving programme, using the copy that was hardcoded on
// the Seed Portals page. Safe to re-run: skipped if a programme with this slug already exists.
// Usage (from server/): node --env-file=.env prisma/seedPrograms.js
import prisma from "../src/utils/db.js";

const ONE_K_CLUB = {
  slug: "the-1k-club",
  title: "The 1k Club",
  subtitle: "Liquidity Engine: 1K-CLUB-V1",
  description:
    "An elite cadre of 10,000 individual partners committing UGX 1,000 Weekly. This fund supports the intellectual and legal infrastructure for 17,000+ mothers.",
  quote:
    "By securing the kitchen table with a shared commit, we stabilize the State. Your UGX 1,000 creates the infrastructure for national sovereignty.",
  bullets: [
    "Quarterly Efficiency Audits & Radical Transparency access.",
    "Direct influence on regional economic strategy.",
  ],
  amount: 1000,
  currency: "UGX",
  frequency: "weekly",
  allowCustomAmount: false,
  goalSupporters: 10000,
  color: "lilac",
  buttonLabel: "Activate My Subscription",
  isPublished: true,
  sortOrder: 0,
};

const existing = await prisma.program.findUnique({ where: { slug: ONE_K_CLUB.slug } });
if (existing) {
  console.log(`skip  ${ONE_K_CLUB.title} (already exists)`);
} else {
  await prisma.program.create({ data: ONE_K_CLUB });
  console.log(`added ${ONE_K_CLUB.title}`);
}
await prisma.$disconnect();

import prisma from "./db.js";

export const EXCHANGE_RATE_KEY = "usdToUgxRate";
const DEFAULT_USD_TO_UGX = 3700;

// UGX per 1 USD, set by admins from the dashboard (stored as a SystemMetric)
export const getUsdToUgxRate = async () => {
  const metric = await prisma.systemMetric.findUnique({ where: { key: EXCHANGE_RATE_KEY } });
  const rate = parseFloat(metric?.value);
  return rate > 0 ? rate : DEFAULT_USD_TO_UGX;
};

export const convertAmount = (amount, from, to, usdToUgx) => {
  const source = (from || "UGX").toUpperCase();
  const target = (to || "UGX").toUpperCase();
  if (source === target) return amount;
  if (source === "USD" && target === "UGX") return amount * usdToUgx;
  if (source === "UGX" && target === "USD") return amount / usdToUgx;
  return amount; // unknown currency pair: count as-is
};

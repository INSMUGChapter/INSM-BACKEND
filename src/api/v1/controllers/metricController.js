import prisma from "../../../utils/db.js";

export const getDashboardMetrics = async (req, res) => {
  try {
    const metrics = await prisma.systemMetric.findMany();
    
    // Calculate total capital received from successful payments
    const payments = await prisma.payment.aggregate({
      where: { status: "SUCCESS" },
      _sum: { amount: true }
    });
    const totalCapitalReceived = payments._sum.amount || 0;

    res.json({
      systemMetrics: metrics,
      totalCapitalReceived
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const updateMetric = async (req, res) => {
  try {
    const { key } = req.params;
    const { value } = req.body;
    
    const metric = await prisma.systemMetric.upsert({
      where: { key },
      update: { value: String(value) },
      create: { key, value: String(value) }
    });
    
    req.app.get("io")?.emit("metrics_updated", { key, value: metric.value });
    
    res.json(metric);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

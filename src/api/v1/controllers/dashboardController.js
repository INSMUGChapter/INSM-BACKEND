import prisma from "../../../utils/db.js";

export const getDashboardStats = async (req, res) => {
  try {
    // In a real app, these would be calculated from real data
    // For now, we return some mock/calculated values from the DB
    const activePartners = await prisma.user.count({
      where: { role: "PARTNER" },
    });

    const totalPayments = await prisma.payment.aggregate({
      where: { status: "SUCCESS" },
      _sum: { amount: true },
    });

    res.json({
      stats: [
        {
          label: "Active Partners",
          value: activePartners.toString(),
          icon: "heroicons:users",
          color: "text-brand-lilac",
        },
        {
          label: "Total Donations",
          value: `UGX ${(totalPayments._sum.amount || 0).toLocaleString()}`,
          icon: "heroicons:currency-dollar",
          color: "text-brand-lilac-300",
        },
        // More stats can be added here
      ],
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

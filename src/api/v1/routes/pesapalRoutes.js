import express from "express";
import { protect, adminOnly } from "../middleware/authMiddleware.js";
import { generateIPN_ID, generatePesaAuthTk } from "../middleware/pesapalmw.js";
import { v4 as uuidv4 } from "uuid";
import prisma from "../../../utils/db.js";
import { returnError } from '../../../utils/returnError.js';
import { pesapalPaymentRequest, pesaCheckStatus } from "../../../services/pesapal.js";
import { getUsdToUgxRate, convertAmount } from "../../../utils/currency.js";
import { seedPaymentFilter } from "../../../utils/tierImpact.js";

const PROJECT_PREFIX = "Project: ";

const router = express.Router();

// 1. Initiate payment (General Donation or Tiers)
router.post("/donate", generatePesaAuthTk, generateIPN_ID, async (req, res, next) => {
  try {
    const {
      amount,
      currency = 'UGX',
      firstname,
      lastname,
      email,
      phonenumber,
      note = '',
      projectId,
      tierId,
      programId
    } = req.body;
    // "weekly" used to fall through to one-time; keep exactly what the donor chose
    const frequency = ['once', 'weekly', 'monthly'].includes(String(req.body.frequency).toLowerCase())
      ? String(req.body.frequency).toLowerCase()
      : 'once';
    let { tierTitle = 'General Donation' } = req.body;

    if (!amount || isNaN(amount) || parseFloat(amount) <= 0) {
      return res.status(400).json({ message: "Invalid amount" });
    }

    if (!['USD', 'UGX'].includes(String(currency).toUpperCase())) {
      return res.status(400).json({ message: "Currency must be USD or UGX" });
    }

    if (!email) {
      return res.status(400).json({ message: "Email is required" });
    }

    // Donations made from a project page are tied to that project
    let project = null;
    if (projectId) {
      project = /^[0-9a-fA-F]{24}$/.test(projectId)
        ? await prisma.project.findUnique({ where: { id: projectId } })
        : null;
      if (!project) {
        return res.status(400).json({ message: "Project not found" });
      }
      tierTitle = `${PROJECT_PREFIX}${project.title}`;
    }

    // Programme payments (e.g. The 1k Club) are tied to their programme
    let program = null;
    if (!project && programId) {
      program = /^[0-9a-fA-F]{24}$/.test(programId)
        ? await prisma.program.findUnique({ where: { id: programId } })
        : null;
      if (!program) {
        return res.status(400).json({ message: "Programme not found" });
      }
      tierTitle = program.title;
    }

    // Seed-a-Cooperative donations carry their tier, so renaming a tier doesn't detach its payments
    let tier = null;
    if (!project && !program && tierId && /^[0-9a-fA-F]{24}$/.test(tierId)) {
      tier = await prisma.investmentTier.findUnique({ where: { id: tierId } });
      if (tier) tierTitle = tier.title;
    }

    // callback URL points back to our client frontend page
    const clientCallbackURL = `${process.env.CLIENT_URL || 'http://localhost:5173'}/payment/callback`;

    const description = `Donation for ${tierTitle} - ${note}`.substring(0, 100);

    const paymentResponse = await pesapalPaymentRequest({
      token: req.bearertk,
      firstName: firstname || 'Guest',
      lastName: lastname || 'Donor',
      description,
      amount: parseFloat(amount),
      currency: currency.toUpperCase(),
      email,
      phone: phonenumber || '',
      ipnID: req.ipn_id,
      callbackURL: clientCallbackURL
    });

    const data = paymentResponse.data;

    if (data.error) {
      console.error('PesaPal submission error:', data.error);
      return res.status(500).json({ message: data.error.message || 'PesaPal request failed' });
    }

    if (data?.order_tracking_id) {
      // Determine user ID if logged in (jwt middleware puts payload on req.user)
      const userId = req.user?.id || null;

      await prisma.payment.create({
        data: {
          userId,
          amount: parseFloat(amount),
          currency: currency.toUpperCase(),
          status: 'PENDING',
          type: frequency === 'once' ? 'ONE_TIME' : 'RECURRING',
          frequency,
          tierTitle,
          donorFirstName: firstname || 'Guest',
          donorLastName: lastname || 'Donor',
          donorEmail: email,
          donorPhone: phonenumber || '',
          orderTrackingId: data.order_tracking_id,
          description,
          ...(project ? { projectId: project.id } : {}),
          ...(tier ? { tierId: tier.id } : {}),
          ...(program ? { programId: program.id } : {}),
        },
      });

      return res.status(200).json({
        order_tracking_id: data.order_tracking_id,
        merchant_reference: data.merchant_reference,
        redirect_url: data.redirect_url,
      });
    } else {
      return res.status(400).json({ message: "Failed to generate tracking ID from PesaPal" });
    }
  } catch (error) {
    console.error('Error initiating payment:', error);
    next(error);
  }
});

// Helper function to update transaction status
async function updateTransactionStatus(orderTrackingId, bearerToken, io) {
  const statusResponse = await pesaCheckStatus({
    token: bearerToken,
    orderTrackingId
  });

  if (!statusResponse || !statusResponse.data) {
    throw new Error('Failed to fetch status from PesaPal');
  }

  const statusData = statusResponse.data;

  const existingPayment = await prisma.payment.findUnique({
    where: { orderTrackingId },
  });

  if (!existingPayment) {
    throw new Error('Payment transaction not found in DB');
  }

  let dbStatus = 'PENDING';
  if (statusData.payment_status_description === 'Completed') {
    dbStatus = 'SUCCESS';
  } else if (statusData.payment_status_description === 'Failed' || statusData.payment_status_description === 'Invalid') {
    dbStatus = 'FAILED';
  }

  const updated = await prisma.payment.update({
    where: { id: existingPayment.id },
    data: {
      status: dbStatus,
      paymentMethod: statusData.payment_method || existingPayment.paymentMethod,
      description: statusData.description || existingPayment.description,
    }
  });

  // Lets the executive notification bell update live when a payment settles
  if (dbStatus === 'SUCCESS' && existingPayment.status !== 'SUCCESS') {
    io?.emit('payment_settled', { id: updated.id });
  }

  return {
    payment_status_description: statusData.payment_status_description,
    amount: updated.amount,
    currency: updated.currency,
    tierTitle: updated.tierTitle,
    donorName: `${updated.donorFirstName} ${updated.donorLastName}`,
    status: updated.status,
    updatedAt: updated.updatedAt
  };
}

// 2. Poll transaction status (Client Callback / Polling)
router.get('/tansact_statuses', generatePesaAuthTk, async (req, res, next) => {
  try {
    const { OrderTrackingId } = req.query;
    if (!OrderTrackingId) {
      return res.status(400).json({ message: "OrderTrackingId query parameter is required" });
    }

    const bearerToken = `Bearer ${req.pesa_access_token}`;
    const result = await updateTransactionStatus(OrderTrackingId, bearerToken, req.app.get("io"));
    return res.status(200).json(result);
  } catch (error) {
    console.error('Status check error:', error);
    res.status(500).json({ message: error.message || 'Internal error checking status' });
  }
});

// Alias for tansact_statuses
router.get('/status', generatePesaAuthTk, async (req, res, next) => {
  try {
    const { orderTrackingId } = req.query;
    if (!orderTrackingId) {
      return res.status(400).json({ message: "orderTrackingId query parameter is required" });
    }

    const bearerToken = `Bearer ${req.pesa_access_token}`;
    const result = await updateTransactionStatus(orderTrackingId, bearerToken, req.app.get("io"));
    return res.status(200).json(result);
  } catch (error) {
    console.error('Status check error:', error);
    res.status(500).json({ message: error.message || 'Internal error checking status' });
  }
});

// 3. IPN callback (PesaPal pushes status changes here)
router.get('/ipn', generatePesaAuthTk, async (req, res, next) => {
  try {
    const { OrderTrackingId, OrderNotificationType } = req.query;
    console.log(`IPN Received: TrackingId=${OrderTrackingId}, Type=${OrderNotificationType}`);

    if (OrderTrackingId) {
      const bearerToken = `Bearer ${req.pesa_access_token}`;
      await updateTransactionStatus(OrderTrackingId, bearerToken, req.app.get("io"));
    }

    // Acknowledge receipt of IPN notification as required by PesaPal
    return res.status(200).json({
      status: 200,
      message: "IPN received successfully"
    });
  } catch (error) {
    console.error('IPN Error:', error);
    res.status(500).send("Error processing IPN");
  }
});

// 4. List payments (for Dashboard)
router.get('/list', protect, adminOnly, async (req, res, next) => {
  try {
    const { page = 1, limit = 10, tab = 'ALL', frequency, tierId } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    let where = {};
    if (tab === 'SEED-A-COOPERATIVE') {
      // Only payments made to one of the Seed-a-Cooperative tiers
      where.AND = [(await seedPaymentFilter()).where];
    } else if (tab === 'PROGRAMS') {
      // Programme payments (e.g. The 1k Club) and general donations; project money lives under Projects
      where.OR = [
        { programId: { not: null } },
        { tierTitle: 'General Donation' },
      ];
    }

    // Narrow to one Seed-a-Cooperative tier (older payments only carry the tier's title)
    if (tierId && /^[0-9a-fA-F]{24}$/.test(tierId)) {
      const tier = await prisma.investmentTier.findUnique({ where: { id: tierId } });
      if (tier) {
        where.AND = [...(where.AND || []), { OR: [{ tierId: tier.id }, { tierTitle: tier.title }] }];
      }
    }

    if (frequency === 'ONE-TIME') {
      where.type = 'ONE_TIME';
    } else if (frequency === 'MONTHLY') {
      where.type = 'RECURRING';
    }

    const payments = await prisma.payment.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: parseInt(limit),
    });

    const total = await prisma.payment.count({ where });

    return res.status(200).json({
      payments,
      total,
      pages: Math.ceil(total / parseInt(limit)),
      currentPage: parseInt(page)
    });
  } catch (error) {
    next(error);
  }
});

// 5. Payment Summary (dashboard stats)
router.get('/summary', protect, adminOnly, async (req, res, next) => {
  try {
    // Total success payments
    const successfulPayments = await prisma.payment.findMany({
      where: { status: 'SUCCESS' }
    });

    // Payments arrive in USD or UGX; report everything as UGX equivalent
    const rate = await getUsdToUgxRate();
    const sumUgx = (list) => list.reduce((acc, curr) => acc + convertAmount(curr.amount, curr.currency, 'UGX', rate), 0);
    const isProject = (p) => !!p.projectId || p.tierTitle?.startsWith(PROJECT_PREFIX);
    const isProgram = (p) => !isProject(p) && (!!p.programId || p.tierTitle === 'General Donation');
    const seed = await seedPaymentFilter();

    return res.status(200).json({
      totalCapital: sumUgx(successfulPayments),
      seedACoopTotal: sumUgx(successfulPayments.filter(seed.matches)),
      programsTotal: sumUgx(successfulPayments.filter(isProgram)),
      projectsTotal: sumUgx(successfulPayments.filter(isProject)),
      successCount: successfulPayments.length
    });
  } catch (error) {
    next(error);
  }
});

export default router;

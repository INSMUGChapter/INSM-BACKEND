// import * as pesapalService from "../services/pesapalService.js";
// import prisma from "../config/db.js";

// export const initiatePayment = async (req, res) => {
//   const { amount, email, phoneNumber, firstName, lastName, type } = req.body;
//   const userId = req.user?.id; // If logged in

//   try {
//     const token = await pesapalService.getAuthToken();
    
//     // Use existing IPN ID or register one (simplified here)
//     const ipnId = process.env.PESAPAL_IPN_ID;

//     const orderData = {
//       id: `ORDER_${Date.now()}`,
//       currency: "UGX",
//       amount: amount,
//       description: type === "RECURRING" ? "Monthly Donation" : "One-time Donation",
//       callback_url: `${process.env.CLIENT_URL}/payment-callback`,
//       notification_id: ipnId,
//       billing_address: {
//         email_address: email,
//         phone_number: phoneNumber,
//         first_name: firstName,
//         last_name: lastName,
//       },
//     };

//     const result = await pesapalService.submitOrder(token, orderData);

//     // Create payment record in DB
//     await prisma.payment.create({
//       data: {
//         userId,
//         amount: parseFloat(amount),
//         type: type || "ONE_TIME",
//         stripeSessionId: result.order_tracking_id, // Reuse this field for tracking
//         status: "PENDING",
//       },
//     });

//     res.json({ redirect_url: result.redirect_url, tracking_id: result.order_tracking_id });
//   } catch (error) {
//     res.status(500).json({ message: error.message });
//   }
// };

// export const handleIPN = async (req, res) => {
//   const { OrderTrackingId, OrderNotificationType } = req.query;

//   try {
//     const token = await pesapalService.getAuthToken();
//     const status = await pesapalService.getTransactionStatus(token, OrderTrackingId);

//     // Update payment status in DB
//     const payment = await prisma.payment.update({
//       where: { stripeSessionId: OrderTrackingId },
//       data: {
//         status: status.payment_status_description === "Completed" ? "SUCCESS" : "FAILED",
//       },
//     });

//     res.json({ message: "IPN processed successfully" });
//   } catch (error) {
//     console.error("IPN Error:", error.message);
//     res.status(500).send("Error processing IPN");
//   }
// };

import express from "express";
import { protect } from "../middleware/authMiddleware.js";
import { generateIPN_ID, generatePesaAuthTk } from "../middleware/pesapalmw.js";
import { v4 as uuidv4 } from "uuid";
import axios from "axios";
import prisma from "../../../utils/db.js";
import { returnError } from '../../../utils/returnError.js';


const router = express.Router();

//make donation
router.post("/donate", generatePesaAuthTk, generateIPN_ID, async (req, res, next) => {
  try {
    let { body } = req;

    const createdUUID = uuidv4(new Date());
    let PESA_URL = "https://pay.pesapal.com/v3";

    let PesaRequestLink = `${PESA_URL}/api/Transactions/SubmitOrderRequest`;

    let headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: req.bearertk,
    };

    let requestParameters = {
      id: createdUUID,

      currency: 'UGX',
      amount: req.body.amount,
      description: `Donation- ${req.body.note}`,
      callback_url: 'https://stream.nyatimotionpictures.com/pesapay/generaldonation/success',
      cancellation_url: 'https://stream.nyatimotionpictures.com/pesapay/cancel',
      notification_id: req.ipn_id,
      branch: '',
      billing_address: {
        phone_number: req.body.phonenumber,
        email_address: req.body.email,
        country_code: '', //optional
        first_name: req.body.firstname, //optional
        middle_name: '',
        last_name: req.body.lastname,
        line_1: '',
        line_2: '',
        city: '',
        state: '',
        postal_code: '',
        zip_code: '',
      },
    };

    let submitOrder = await axios.post(
      PesaRequestLink,
      requestParameters,
      { headers: headers }
    );

    if (submitOrder.data.error) {
      console.log('error', data.error);
      returnError(data.error.message, 500);
    }

    if (submitOrder?.data?.order_tracking_id) {
      await prisma.webDonation.create({
        data: {
          transactionType: 'donation',
          paymentType: 'PesaPal -',
          amount: req.body.amount,
          purpose: req.body.note,
          currency: 'UGX',
          email: req.body.email,
          phonenumber: req.body.phonenumber,
          firstname: req.body.firstname,
          lastname: req.body.lastname,
          orderTrackingId: submitOrder.data.order_tracking_id,
          payment_status_description: 'Pending',
          status_reason: '',
        },
      });
    }

    res.status(200).json({
      ...submitOrder.data,
    });


  } catch (error) {
    if (!error.statusCode) {
      error.statusCode = 500;
    }
    next(error);
  }
});

/** route for pesapal-status-notification only */
router.get('/tansact_statuses', generatePesaAuthTk, async (req, res, next) => {
  try {

    const { OrderTrackingId } = req.query;

    let PESA_URL = "https://pay.pesapal.com/v3";
    let PesaRequestLink = `${PESA_URL}/api/Transactions/GetTransactionStatus?orderTrackingId=${OrderTrackingId}`;

    let headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: req.pesa_access_token,
    };

    let submitStatusRequest = await axios.get(PesaRequestLink, {
      headers: headers,
    });

    // const { data } = pesaCheckStatus({
    //     token: req.bearertk,
    //     orderTrackingId: OrderTrackingId,
    // });

    if (!submitStatusRequest.data) {
      returnError('Something went wrong!!', 400);
    }

    const existingTransact = await prisma.webDonation.findFirst({
      where: {
        orderTrackingId: OrderTrackingId,
      },
    });

    if (!existingTransact.id) {
      returnError('Transaction not found', 404);
    }

    if (existingTransact.payment_status_description !== 'Pending') {
      res.status(200).json({
        payment_status_description:
          submitStatusRequest.data.payment_status_description,
        paidAmount: amount,
        paymentType: `PesaPal-${submitStatusRequest.data.payment_method}`,
        transactionId: existingTransact.id,
        currency: submitStatusRequest.data.currency,
      });

    } else {

      const updatedTransaction = await prisma.webDonation.update({
        where: { id: existingTransact.id },
        data: {
          payment_status_description: submitStatusRequest.data.payment_status_description,
          status_reason: submitStatusRequest.data.description ?? '',
          currency: submitStatusRequest.data.currency ?? '',
          paidAmount: submitStatusRequest.data.amount,
          paymentType: `PesaPal-${submitStatusRequest.data.payment_method}`,
          transactionId: existingTransact.id ?? '',
        },
      });


      res.status(200).json({
        payment_status_description:
          submitStatusRequest.data.payment_status_description,
        paidAmount: submitStatusRequest.data.amount,
        paymentType: `PesaPal-${submitStatusRequest.data.payment_method}`,
        transactionId: existingTransact.id,
        currency: submitStatusRequest.data.currency,
        status: 200,
        orderNotificationType: 'IPNCHANGE',
        orderTrackingId: OrderTrackingId,
      });

    }
  } catch (error) {
    if (!error.statusCode) {
      error.statusCode = 500;
      console.log('error', error);
    }
    next(error);
  }
});

// Public route for PesaPal IPN
// router.get("/ipn", handleIPN);

// Protected or public route for initiating payment
// router.post("/initiate", (req, res, next) => {
//   // If token is provided, protect, otherwise allow guest
//   if (req.headers.authorization) {
//     return protect(req, res, next);
//   }
//   next();
// }, initiatePayment);

export default router;

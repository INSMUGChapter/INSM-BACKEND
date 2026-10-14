import axios from "axios";
import dotenv from "dotenv";

dotenv.config();

const BASE_URL = process.env.PESAPAL_BASE_URL;

export const getAuthToken = async () => {
  try {
    const response = await axios.post(`${BASE_URL}/api/Auth/RequestToken`, {
      consumer_key: process.env.PESAPAL_CONSUMER_KEY || process.env.SANDBOX_PESA_KEY,
      consumer_secret: process.env.PESAPAL_CONSUMER_SECRET || process.env.SANDBOX_PESA_SECRET,
    });
    return response.data.token;
  } catch (error) {
    console.error("Error getting PesaPal token:", error.response?.data || error.message);
    throw error;
  }
};

export const registerIPN = async (token, ipnUrl) => {
  try {
    const response = await axios.post(
      `${BASE_URL}/api/URLRegister/RegisterIPN`,
      {
        url: ipnUrl,
        ipn_notification_type: "GET",
      },
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    return response.data.ipn_id;
  } catch (error) {
    console.error("Error registering IPN:", error.response?.data || error.message);
    throw error;
  }
};

export const submitOrder = async (token, orderData) => {
  try {
    const response = await axios.post(
      `${BASE_URL}/api/Transactions/SubmitOrderRequest`,
      orderData,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    return response.data;
  } catch (error) {
    console.error("Error submitting PesaPal order:", error.response?.data || error.message);
    throw error;
  }
};

export const getTransactionStatus = async (token, orderTrackingId) => {
  try {
    const response = await axios.get(
      `${BASE_URL}/api/Transactions/GetTransactionStatus?orderTrackingId=${orderTrackingId}`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    return response.data;
  } catch (error) {
    console.error("Error getting transaction status:", error.response?.data || error.message);
    throw error;
  }
};

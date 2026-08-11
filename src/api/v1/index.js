import express from "express";
import paymentRoutes from "./routes/paymentRoutes.js";
import { requestLogger } from './middleware/requestLogger.js';

const router = express.Router();

const endpoints = [
    { path: "/payment", router: paymentRoutes }
];

endpoints.forEach((endpoint) => {
    router.use(endpoint.path, requestLogger, endpoint.router);
})

export default router;
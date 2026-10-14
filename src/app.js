import express from "express";
import cors from "cors";
import morgan from "morgan";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from 'url';

import authRoutes from "./api/v1/routes/authRoutes.js";
import pesapalRoutes from "./api/v1/routes/pesapalRoutes.js";
import dashboardRoutes from "./api/v1/routes/dashboardRoutes.js";
import applicationRoutes from "./api/v1/routes/applicationRoutes.js";
import articleRoutes from "./api/v1/routes/articleRoutes.js";
import metricRoutes from "./api/v1/routes/metricRoutes.js";
import photoRoutes from "./api/v1/routes/photoRoutes.js";
import tierRoutes from "./api/v1/routes/tierRoutes.js";
import albumRoutes from "./api/v1/routes/albumRoutes.js";
import projectRoutes from "./api/v1/routes/projectRoutes.js";
import programRoutes from "./api/v1/routes/programRoutes.js";
import networkRoutes from "./api/v1/routes/networkRoutes.js";
import partnerRoutes from "./api/v1/routes/partnerRoutes.js";
import fieldRoutes from "./api/v1/routes/fieldRoutes.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config();

const app = express();

// Middleware
app.use(cors());
app.use(express.json());
app.use(morgan("dev"));

// Serve static files from the public directory
app.use('/uploads', express.static(path.join(__dirname, '../public/uploads')));

// Root route
app.get("/", (req, res) => {
  res.json({ message: "ISMN API is running" });
});

// Routes
app.use("/api/auth", authRoutes);
app.use("/api/payments", pesapalRoutes);
app.use("/api/v1/payment/pesapal", pesapalRoutes);
app.use("/api/dashboard", dashboardRoutes);
app.use("/api/v1/applications", applicationRoutes);
app.use("/api/v1/articles", articleRoutes);
app.use("/api/v1/metrics", metricRoutes);
app.use("/api/v1/photos", photoRoutes);
app.use("/api/v1/albums", albumRoutes);
app.use("/api/v1/tiers", tierRoutes);
app.use("/api/v1/projects", projectRoutes);
app.use("/api/v1/programs", programRoutes);
app.use("/api/v1/network", networkRoutes);
app.use("/api/v1/partner", partnerRoutes);
app.use("/api/v1/field", fieldRoutes);

// Error handling middleware
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(err.status || 500).json({
    message: err.message || "Internal Server Error",
  });
});

export default app;

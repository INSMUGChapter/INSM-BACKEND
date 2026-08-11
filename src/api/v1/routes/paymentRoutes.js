import express from "express";

const router = express.Router();

router.use("/pesapal", pesapalRoutes);

export default router;
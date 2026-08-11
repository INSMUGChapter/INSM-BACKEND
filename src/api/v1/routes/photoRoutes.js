import express from "express";
import { getPhotos, uploadPhoto, servePhoto, deletePhoto, updatePhoto, incrementPhotoView } from "../controllers/photoController.js";
import { upload } from "../../../middleware/upload.js";

const router = express.Router();

router.get("/", getPhotos);
router.post("/", upload.single("image"), uploadPhoto);
router.get("/:id/view", servePhoto);
router.put("/:id", updatePhoto);
router.delete("/:id", deletePhoto);
router.patch("/:id/view", incrementPhotoView);

export default router;

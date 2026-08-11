import express from "express";
import { getAlbums, createAlbum, updateAlbum, deleteAlbum, incrementAlbumView } from "../controllers/albumController.js";

const router = express.Router();

router.get("/", getAlbums);
router.post("/", createAlbum);
router.put("/:id", updateAlbum);
router.delete("/:id", deleteAlbum);
router.patch("/:id/view", incrementAlbumView);

export default router;

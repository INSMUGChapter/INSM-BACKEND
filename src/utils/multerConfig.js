import multer from "multer";
import path from "path";
import fs from "fs";
import { PUBLIC_DIR } from "./paths.js";

// Ensure the directory exists
const uploadDir = path.join(PUBLIC_DIR, "uploads/audio");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

// Storage configuration
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    const uniqueSuffix = Date.now() + "-" + Math.round(Math.random() * 1e9);
    cb(null, "audio-" + uniqueSuffix + path.extname(file.originalname));
  },
});

// File filter for audio files
const fileFilter = (req, file, cb) => {
  if (
    file.mimetype.startsWith("audio/") ||
    file.originalname.match(/\.(mp3|wav|ogg|m4a)$/)
  ) {
    cb(null, true);
  } else {
    cb(new Error("Not an audio file! Please upload only audio files."), false);
  }
};

// Configured multer instance
const uploadAudio = multer({
  storage: storage,
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB size limit
  },
  fileFilter: fileFilter,
});

export default uploadAudio;

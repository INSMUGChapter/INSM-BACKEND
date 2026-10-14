import prisma from "../../../utils/db.js";
import { MongoClient, GridFSBucket, ObjectId } from "mongodb";
import { getPhotoUsage } from "../../../utils/photoUsage.js";

// MongoDB GridFS setup
const client = new MongoClient(process.env.DATABASE_URL);
let bucket;

client.connect().then(() => {
  const db = client.db(); // uses default DB from URL
  bucket = new GridFSBucket(db, { bucketName: 'photos' });
  console.log("Connected to MongoDB GridFS for photos");
}).catch(console.error);

export const getPhotos = async (req, res) => {
  try {
    const photos = await prisma.photo.findMany({
      select: {
        id: true,
        name: true,
        caption: true,
        contentType: true,
        size: true,
        resolution: true,
        createdAt: true,
        uploadedBy: true,
        albumId: true,
        region: true,
        views: true
      },
      orderBy: { createdAt: "desc" }
    });
    const usage = await getPhotoUsage();
    res.json(photos.map((photo) => ({ ...photo, usedIn: usage.get(photo.id) || [] })));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const uploadPhoto = async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ message: "No file provided" });
    }

    const { caption, name, resolution, albumId, uploadedBy, region } = req.body;

    // Create an upload stream to GridFS
    const filename = req.file.originalname || `upload-${Date.now()}`;
    const uploadStream = bucket.openUploadStream(filename, {
      contentType: req.file.mimetype
    });

    uploadStream.end(req.file.buffer);

    uploadStream.on('error', (error) => {
      return res.status(500).json({ message: "GridFS upload error: " + error.message });
    });

    uploadStream.on('finish', async () => {
      try {
        const photo = await prisma.photo.create({
          data: {
            gridFsId: uploadStream.id.toString(),
            name: name || filename,
            region,
            caption,
            contentType: req.file.mimetype,
            size: req.file.size,
            resolution,
            albumId: albumId || null,
            uploadedBy
          }
        });

        res.status(201).json({
          id: photo.id,
          name: photo.name,
          caption: photo.caption,
          contentType: photo.contentType,
          createdAt: photo.createdAt,
          uploadedBy: photo.uploadedBy,
          albumId: photo.albumId,
          region: photo.region,
          url: `/api/v1/photos/${photo.id}/view`
        });
      } catch (dbError) {
        res.status(500).json({ message: "DB Error: " + dbError.message });
      }
    });

  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const updatePhoto = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, caption, albumId, region } = req.body;

    const photo = await prisma.photo.update({
      where: { id },
      data: {
        name,
        caption,
        region,
        albumId: albumId || null
      }
    });

    res.json(photo);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const servePhoto = async (req, res) => {
  try {
    const { id } = req.params;
    const photo = await prisma.photo.findUnique({
      where: { id }
    });

    if (!photo) {
      return res.status(404).json({ message: "Photo not found" });
    }

    res.set("Content-Type", photo.contentType);

    if (photo.gridFsId) {
      // Serve from GridFS
      const downloadStream = bucket.openDownloadStream(new ObjectId(photo.gridFsId));
      downloadStream.on('error', () => {
        res.status(404).end();
      });
      downloadStream.pipe(res);
    } else if (photo.data) {
      // Fallback to legacy Bytes column
      res.send(photo.data);
    } else {
      res.status(404).json({ message: "Photo data missing" });
    }
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// Removes a photo's GridFS file and its DB record
export const removePhoto = async (photo) => {
  if (photo.gridFsId) {
    try {
      await bucket.delete(new ObjectId(photo.gridFsId));
    } catch (err) {
      console.warn("Could not delete from GridFS:", err.message);
    }
  }

  await prisma.photo.delete({ where: { id: photo.id } });
};

// Deletes photos that are no longer used by any blog or project and aren't in an album.
// Call after saving a change that removed images; anything still referenced is kept.
export const cleanupUnusedPhotos = async (photoIds) => {
  const ids = [...new Set(photoIds)].filter((id) => /^[0-9a-fA-F]{24}$/.test(id));
  if (ids.length === 0) return 0;

  const usage = await getPhotoUsage();
  const candidates = await prisma.photo.findMany({ where: { id: { in: ids.filter((id) => !usage.has(id)) } } });

  let deleted = 0;
  for (const photo of candidates) {
    if (photo.albumId) continue; // curated in the Media Library
    try {
      await removePhoto(photo);
      deleted++;
    } catch (err) {
      console.warn(`Could not delete unused photo ${photo.id}:`, err.message);
    }
  }
  return deleted;
};

export const deletePhoto = async (req, res) => {
  try {
    const { id } = req.params;

    const photo = await prisma.photo.findUnique({ where: { id } });
    if (!photo) {
      return res.status(404).json({ message: "Photo not found" });
    }

    await removePhoto(photo);
    res.json({ message: "Photo deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const incrementPhotoView = async (req, res) => {
  try {
    const { id } = req.params;
    const photo = await prisma.photo.update({
      where: { id },
      data: { views: { increment: 1 } }
    });
    res.json({ views: photo.views });
  } catch (error) {
    console.error("[incrementPhotoView error]", error.message);
    res.status(500).json({ message: error.message });
  }
};

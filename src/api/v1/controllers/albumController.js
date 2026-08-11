import prisma from "../../../utils/db.js";

export const getAlbums = async (req, res) => {
  try {
    const albums = await prisma.album.findMany({
      orderBy: { createdAt: "desc" }
    });
    res.json(albums);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const createAlbum = async (req, res) => {
  try {
    const { name, isPublished, region } = req.body;
    if (!name) {
      return res.status(400).json({ message: "Album name is required" });
    }

    const album = await prisma.album.create({
      data: {
        name,
        region,
        isPublished: Boolean(isPublished)
      }
    });

    res.status(201).json(album);
  } catch (error) {
    if (error.code === 'P2002') {
      return res.status(400).json({ message: "An album with this name already exists" });
    }
    res.status(500).json({ message: error.message });
  }
};

export const updateAlbum = async (req, res) => {
  try {
    const { id } = req.params;
    const { name, isPublished, region } = req.body;

    const album = await prisma.album.update({
      where: { id },
      data: {
        name,
        region,
        isPublished: isPublished !== undefined ? Boolean(isPublished) : undefined
      }
    });

    res.json(album);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const deleteAlbum = async (req, res) => {
  try {
    const { id } = req.params;
    
    // Unlink photos from the album instead of deleting them
    await prisma.photo.updateMany({
      where: { albumId: id },
      data: { albumId: null }
    });

    await prisma.album.delete({
      where: { id }
    });

    res.json({ message: "Album deleted successfully" });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

export const incrementAlbumView = async (req, res) => {
  try {
    const { id } = req.params;
    const album = await prisma.album.update({
      where: { id },
      data: { views: { increment: 1 } }
    });
    res.json(album);
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

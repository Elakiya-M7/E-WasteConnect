const fs = require('fs');
const cloudinary = require('cloudinary').v2;

if (process.env.CLOUDINARY_CLOUD_NAME) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET
  });
}

async function uploadImage(file, folder = 'ewaylink') {
  if (!process.env.CLOUDINARY_CLOUD_NAME) {
    return { url: `/api/media/${file.filename}`, publicId: null };
  }
  try {
    const result = await cloudinary.uploader.upload(file.path, { folder });
    return { url: result.secure_url, publicId: result.public_id };
  } finally {
    fs.rmSync(file.path, { force: true });
  }
}

module.exports = { uploadImage };

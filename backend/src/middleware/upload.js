const multer = require('multer');
const fs = require('fs');
const path = require('path');

const uploadDirectory = path.resolve(__dirname, '../../uploads');
fs.mkdirSync(uploadDirectory, { recursive: true });

const storage = multer.diskStorage({
  destination: uploadDirectory,
  filename: (_req, file, cb) => {
    const extension = { 'image/jpeg':'.jpg', 'image/png':'.png', 'image/webp':'.webp' }[file.mimetype];
    cb(null, `${Date.now()}-${Math.round(Math.random() * 1e9)}${extension}`);
  }
});

module.exports = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!/^image\/(jpeg|png|webp)$/.test(file.mimetype)) return cb(new Error('Only JPEG, PNG and WebP images are allowed'));
    cb(null, true);
  }
});

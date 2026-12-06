const express = require('express');
const path = require('path');
const fs = require('fs');
const pool = require('../config/db');
const { authenticate } = require('../middleware/auth');

const router = express.Router();
const uploadDirectory = path.resolve(__dirname, '../../uploads');

router.get('/:filename', authenticate, async (req,res,next) => {
  try {
    const filename = path.basename(req.params.filename);
    if (filename !== req.params.filename || !/^[\w.-]+\.(jpg|png|webp)$/i.test(filename)) {
      return res.status(400).json({ message:'Invalid media path' });
    }
    const url = `/api/media/${filename}`;
    const checks = [
      ['SELECT 1 FROM waste_lots WHERE photo_url=?', [url]],
      ['SELECT 1 FROM weight_records WHERE evidence_url=?', [url]],
      ['SELECT 1 FROM dispute_evidence WHERE file_url=?', [url]],
      ['SELECT 1 FROM recycler_documents WHERE file_url=?', [url]]
    ];
    let referenced = false;
    for (const [query,params] of checks) {
      const [rows] = await pool.execute(query,params);
      if (rows.length) { referenced=true; break; }
    }
    if (!referenced) return res.status(404).json({ message:'Media file not found' });

    if (req.user.role !== 'admin') {
      const ownershipQueries = [];
      if (req.user.role === 'collector') {
        ownershipQueries.push(
          ['SELECT 1 FROM waste_lots WHERE photo_url=? AND collector_id=?', [url,req.user.sub]],
          [`SELECT 1 FROM weight_records wr JOIN pickups p ON p.id=wr.pickup_id
            JOIN cluster_members cm ON cm.cluster_id=p.cluster_id JOIN waste_lots l ON l.id=cm.lot_id
            WHERE wr.evidence_url=? AND l.collector_id=?
              AND (wr.lot_id=l.id OR wr.lot_id IS NULL) LIMIT 1`, [url,req.user.sub]],
          [`SELECT 1 FROM dispute_evidence de JOIN disputes d ON d.id=de.dispute_id
            WHERE de.file_url=? AND d.raised_by=?`, [url,req.user.sub]]
        );
      } else if (req.user.role === 'recycler') {
        ownershipQueries.push(
          [`SELECT 1 FROM weight_records wr JOIN pickups p ON p.id=wr.pickup_id
            JOIN recycler_profiles rp ON rp.id=p.recycler_profile_id
            WHERE wr.evidence_url=? AND rp.user_id=?`, [url,req.user.sub]],
          [`SELECT 1 FROM recycler_documents rd JOIN recycler_profiles rp ON rp.id=rd.recycler_profile_id
            WHERE rd.file_url=? AND rp.user_id=?`, [url,req.user.sub]],
          [`SELECT 1 FROM dispute_evidence de JOIN disputes d ON d.id=de.dispute_id
            JOIN transactions t ON t.id=d.transaction_id JOIN pickups p ON p.id=t.pickup_id
            JOIN recycler_profiles rp ON rp.id=p.recycler_profile_id
            WHERE de.file_url=? AND rp.user_id=?`, [url,req.user.sub]]
        );
      }
      let permitted = false;
      for (const [query,params] of ownershipQueries) {
        const [rows] = await pool.execute(query,params);
        if (rows.length) { permitted=true; break; }
      }
      if (!permitted) return res.status(403).json({ message:'You cannot view this media file' });
    }

    const filePath = path.resolve(uploadDirectory,filename);
    if (!filePath.startsWith(`${uploadDirectory}${path.sep}`) || !fs.existsSync(filePath)) {
      return res.status(404).json({ message:'Media file not found' });
    }
    res.sendFile(filePath);
  } catch (error) { next(error); }
});

module.exports = router;

const express = require('express');
const { z } = require('zod');
const fs = require('fs');
const pool = require('../config/db');
const upload = require('../middleware/upload');
const { authenticate, authorize } = require('../middleware/auth');
const { uploadImage } = require('../utils/cloudinary');
const { haversineKm } = require('../utils/geo');
const { extractVoiceDetails } = require('../utils/voiceExtraction');
const { createPickup } = require('../utils/pickup');

const router = express.Router();

async function notify(userId, title, message, type = 'info', io) {
  await pool.execute('INSERT INTO notifications (user_id,title,message,type) VALUES (?,?,?,?)', [userId,title,message,type]);
  io?.to(`user:${userId}`).emit('notification', { title,message,type });
}

router.get('/materials', authenticate, async (_req, res) => {
  const [rows] = await pool.execute('SELECT * FROM materials ORDER BY category,name');
  res.json(rows);
});

router.post('/classify', authenticate, authorize('collector'), upload.single('photo'), async (req,res,next) => {
  if (!req.file) return res.status(400).json({ message:'Upload a waste photo to request a category suggestion' });
  if (!process.env.GEMINI_API_KEY) {
    fs.rmSync(req.file.path,{force:true});
    return res.status(503).json({
      message:'Image suggestions are not configured. Set GEMINI_API_KEY in backend/.env, then restart the backend. Manual selection remains available.',
      missingEnvironmentVariable:'GEMINI_API_KEY'
    });
  }
  try {
    const [materials] = await pool.execute('SELECT name FROM materials ORDER BY name');
    const allowed = materials.map(item => item.name);
    const image = fs.readFileSync(req.file.path).toString('base64');
    const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`,
      {
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({
          contents:[{parts:[
            {text:`Suggest one material name from this exact list based only on visible material type: ${allowed.join(', ')}. Do not estimate weight. Reply with only the exact material name, or Unknown.`},
            {inline_data:{mime_type:req.file.mimetype,data:image}}
          ]}],
          generationConfig:{temperature:0,maxOutputTokens:30}
        })
      }
    );
    if (!response.ok) {
      const details = await response.text();
      console.error(`Gemini classification failed (${response.status}): ${details.slice(0,500)}`);
      return res.status(502).json({ message:'Image suggestion service failed. Select the material category manually.' });
    }
    const result = await response.json();
    const suggestion = String(result.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
    res.json({
      suggestion:allowed.find(name => name.toLowerCase()===suggestion.toLowerCase()) || null,
      isSuggestion:true,
      message:'Visual classification is only a suggestion; confirm or correct the material yourself.'
    });
  } catch (error) {
    next(error);
  } finally {
    fs.rmSync(req.file.path,{force:true});
  }
});

router.post('/voice/parse', authenticate, async (req, res) => {
  const text = String(req.body.text || '').trim();
  if (!text) return res.status(400).json({ message: 'Please provide spoken text' });
  const [materials] = await pool.execute('SELECT name FROM materials ORDER BY name');
  res.json(extractVoiceDetails(text, materials.map(material => material.name)));
});

router.post('/', authenticate, authorize('collector'), upload.single('photo'), async (req, res, next) => {
  const conn = await pool.getConnection();
  try {
    const body = req.body;
    const parsed = z.object({
      materialId: z.coerce.number().int().positive(),
      qualityGrade: z.string().min(1).max(80),
      estimatedWeightKg: z.coerce.number().positive(),
      latitude: z.coerce.number().min(-90).max(90),
      longitude: z.coerce.number().min(-180).max(180),
      address: z.string().max(255).optional(),
      aiSuggestedCategory: z.string().optional()
    }).parse(body);
    let photo = null;
    if (req.file) photo = await uploadImage(req.file, 'ewaylink/waste-lots');
    const [materials] = await conn.execute('SELECT id FROM materials WHERE id=?', [parsed.materialId]);
    if (!materials[0]) return res.status(400).json({ message:'Unknown recyclable material' });
    await conn.beginTransaction();
    const [result] = await conn.execute(
      `INSERT INTO waste_lots (collector_id,material_id,quality_grade,estimated_weight_kg,latitude,longitude,address,photo_url,photo_public_id,ai_suggested_category)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      [req.user.sub,parsed.materialId,parsed.qualityGrade,parsed.estimatedWeightKg,parsed.latitude,parsed.longitude,parsed.address || null,
       photo?.url || null,photo?.publicId || null,parsed.aiSuggestedCategory || null]
    );
    await conn.execute('INSERT INTO location_records (user_id,latitude,longitude,label,source) VALUES (?,?,?,?,?)',
      [req.user.sub,parsed.latitude,parsed.longitude,parsed.address || 'Waste lot location','manual']);

    const radius = Number(process.env.CLUSTER_RADIUS_KM || 3);
    const [existingClusters] = await conn.execute(
      `SELECT c.* FROM clusters c
       WHERE c.material_id=? AND c.quality_grade=?
         AND c.status IN ('forming','eligible','offered')
         AND NOT EXISTS (
           SELECT 1 FROM cluster_members cm JOIN waste_lots l ON l.id=cm.lot_id
           WHERE cm.cluster_id=c.id
             AND (l.material_id<>c.material_id OR l.quality_grade<>c.quality_grade)
         )
       FOR UPDATE`,
      [parsed.materialId,parsed.qualityGrade]
    );
    let clusterId = null;
    for (const cluster of existingClusters) {
      if (cluster.latitude != null && cluster.longitude != null &&
          haversineKm(
            { latitude: parsed.latitude, longitude: parsed.longitude },
            { latitude: Number(cluster.latitude), longitude: Number(cluster.longitude) }
          ) <= radius) {
        clusterId = cluster.id;
        break;
      }
    }
    if (!clusterId) {
      const [cluster] = await conn.execute(
        `INSERT INTO clusters (material_id,quality_grade,total_weight_kg,latitude,longitude,radius_km,status)
         VALUES (?,?,?,?,?,?,'forming')`,
        [parsed.materialId,parsed.qualityGrade, parsed.estimatedWeightKg, parsed.latitude, parsed.longitude, radius]
      );
      clusterId = cluster.insertId;
    }
    await conn.execute(
      `INSERT IGNORE INTO cluster_members (cluster_id,lot_id,contribution_kg) VALUES (?,?,?)`,
      [clusterId, result.insertId, parsed.estimatedWeightKg]
    );
    await conn.execute(`UPDATE waste_lots SET status='clustered' WHERE id=?`, [result.insertId]);
    const [[clusterTotals]] = await conn.execute(
      `SELECT COALESCE(SUM(cm.contribution_kg),0) total,
              AVG(l.latitude) latitude, AVG(l.longitude) longitude,
              COUNT(DISTINCT cm.lot_id) member_count
       FROM cluster_members cm JOIN waste_lots l ON l.id=cm.lot_id
       JOIN clusters c ON c.id=cm.cluster_id
       WHERE cm.cluster_id=? AND l.material_id=c.material_id
         AND l.quality_grade=c.quality_grade AND l.status IN ('available','clustered')`,
      [clusterId]
    );
    await conn.execute(
      `UPDATE clusters SET material_id=?,quality_grade=?,total_weight_kg=?,latitude=?,longitude=?,
        status=CASE WHEN status='accepted' THEN status ELSE 'forming' END
       WHERE id=?`,
      [parsed.materialId,parsed.qualityGrade,clusterTotals.total, clusterTotals.latitude, clusterTotals.longitude, clusterId]
    );
    const [requests] = await conn.execute(
      `SELECT rr.*,rp.user_id,rr.recycler_profile_id,rm.indicative_rate
       FROM recycler_requests rr
       JOIN recycler_profiles rp ON rp.id=rr.recycler_profile_id
       JOIN recycler_materials rm ON rm.recycler_profile_id=rp.id
        AND rm.material_id=rr.material_id AND rm.accepted_grade=rr.quality_grade
       WHERE rr.material_id=? AND rr.quality_grade=?
         AND rr.fallback_status='waiting'
         AND rp.verification_status='verified' AND rp.pickup_available=TRUE`,
      [parsed.materialId, parsed.qualityGrade]
    );
    for (const request of requests) {
      await conn.execute(`UPDATE recycler_requests SET cluster_id=?,available_qty_kg=? WHERE id=?`, [clusterId, clusterTotals.total, request.id]);
      if (Number(clusterTotals.total) >= Number(request.requested_qty_kg)) {
        await conn.execute(
          `UPDATE clusters SET status='offered' WHERE id=? AND status IN ('forming','eligible','offered')`,
          [clusterId]
        );
        await conn.execute(
          `INSERT INTO recycler_offers
           (recycler_profile_id,cluster_id,recycler_request_id,rate_per_kg,terms,status)
           VALUES (?,?,?,?, 'Requested quantity reached; recycler acceptance required','pending')
           ON DUPLICATE KEY UPDATE
             recycler_request_id=VALUES(recycler_request_id),
             rate_per_kg=VALUES(rate_per_kg),
             terms=VALUES(terms),
             status=IF(status IN ('rejected','reassigned','collector_declined'),'pending',status),
             requested_at=CURRENT_TIMESTAMP`,
          [request.recycler_profile_id, clusterId, request.id, request.indicative_rate]
        );
      }
    }
    await conn.commit();
    notify(req.user.sub,'Waste lot created','Your recyclable lot was added and is now being matched.', 'lot', req.app.get('io'));
    res.status(201).json({ id: result.insertId, message: 'Waste lot created' });
  } catch (error) {
    await conn.rollback();
    if (error?.issues) return res.status(400).json({ message: error.issues[0].message });
    next(error);
  } finally { conn.release(); }
});

router.get('/mine', authenticate, authorize('collector'), async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT l.*,m.name AS material_name,m.category FROM waste_lots l
     JOIN materials m ON m.id=l.material_id WHERE l.collector_id=? ORDER BY l.created_at DESC`, [req.user.sub]);
  res.json(rows);
});

router.post('/cluster/rebuild', authenticate, authorize('collector','admin'), async (req, res, next) => {
  const conn = await pool.getConnection();
  const notifications = [];
  try {
    await conn.beginTransaction();
    await conn.execute(
      `UPDATE waste_lots l JOIN cluster_members cm ON cm.lot_id=l.id
       JOIN clusters c ON c.id=cm.cluster_id SET l.status='available'
       WHERE c.status='cancelled' AND l.status='clustered'`
    );
    await conn.execute(
      `DELETE cm FROM cluster_members cm JOIN clusters c ON c.id=cm.cluster_id WHERE c.status='cancelled'`
    );
    const [lots] = await conn.execute(
      `SELECT l.*,m.name material_name,c.id existing_cluster_id
       FROM waste_lots l JOIN materials m ON m.id=l.material_id
       LEFT JOIN cluster_members cm ON cm.lot_id=l.id
       LEFT JOIN clusters c ON c.id=cm.cluster_id AND c.status='forming'
       WHERE l.status='available' OR (l.status='clustered' AND c.id IS NOT NULL)
       ORDER BY l.created_at,l.id FOR UPDATE`);
    const radius = Number(process.env.CLUSTER_RADIUS_KM || 3);
    const formingClusterIds = [...new Set(lots.map(lot => lot.existing_cluster_id).filter(Boolean))];
    if (formingClusterIds.length) {
      const placeholders = formingClusterIds.map(() => '?').join(',');
      await conn.execute(`DELETE FROM cluster_members WHERE cluster_id IN (${placeholders})`, formingClusterIds);
    }
    const used = new Set();
    const reusedClusterIds = new Set();
    let created = 0;
    for (const lot of lots) {
      if (used.has(lot.id)) continue;
      const members = [lot];
      used.add(lot.id);
      for (const candidate of lots) {
        if (used.has(candidate.id) || candidate.material_id !== lot.material_id || candidate.quality_grade !== lot.quality_grade) continue;
        const withinClusterRadius = members.every(member =>
          haversineKm(
            { latitude:Number(member.latitude),longitude:Number(member.longitude) },
            { latitude:Number(candidate.latitude),longitude:Number(candidate.longitude) }
          ) <= radius
        );
        if (withinClusterRadius) {
          members.push(candidate); used.add(candidate.id);
        }
      }
      if (members.length === 0) continue;
      const total = members.reduce((sum,m) => sum + Number(m.estimated_weight_kg),0);
      const lat = members.reduce((sum,m) => sum + Number(m.latitude),0) / members.length;
      const lon = members.reduce((sum,m) => sum + Number(m.longitude),0) / members.length;
      const clusterIds = [...new Set(members.map(member => member.existing_cluster_id).filter(Boolean))]
        .filter(clusterId => !reusedClusterIds.has(clusterId));
      const previousMemberCount = members.filter(member => member.existing_cluster_id).length;
      const clusterChanged = members.length > previousMemberCount || clusterIds.length > 1 || !clusterIds.length;
      let clusterId;
      if (clusterIds.length) {
        clusterId = clusterIds[0];
        reusedClusterIds.add(clusterId);
        for (const oldClusterId of clusterIds.slice(1)) {
          await conn.execute('UPDATE recycler_requests SET cluster_id=? WHERE cluster_id=?', [clusterId,oldClusterId]);
          await conn.execute('DELETE FROM clusters WHERE id=? AND status=\'forming\'', [oldClusterId]);
        }
        await conn.execute(
          `UPDATE clusters SET material_id=?,quality_grade=?,total_weight_kg=?,latitude=?,longitude=?,radius_km=?,status='forming'
           WHERE id=? AND status='forming'`,
          [lot.material_id,lot.quality_grade,total,lat,lon,radius,clusterId]
        );
      } else {
        const [cluster] = await conn.execute(
          `INSERT INTO clusters (material_id,quality_grade,total_weight_kg,latitude,longitude,radius_km,status)
           VALUES (?,?,?,?,?,?,'forming')`,
          [lot.material_id,lot.quality_grade,total,lat,lon,radius]
        );
        clusterId = cluster.insertId;
      }
      for (const member of members) {
        await conn.execute('INSERT INTO cluster_members (cluster_id,lot_id,contribution_kg) VALUES (?,?,?)',
          [clusterId,member.id,member.estimated_weight_kg]);
        await conn.execute(`UPDATE waste_lots SET status='clustered' WHERE id=?`, [member.id]);
      }
      const [eligibleRequests] = await conn.execute(
        `SELECT rr.id,rr.requested_qty_kg,rr.recycler_profile_id,rp.user_id,
                rp.latitude,rp.longitude,rm.indicative_rate
         FROM recycler_requests rr
         JOIN recycler_profiles rp ON rp.id=rr.recycler_profile_id
         JOIN recycler_materials rm ON rm.recycler_profile_id=rp.id
           AND rm.material_id=rr.material_id AND rm.accepted_grade=rr.quality_grade
         WHERE rr.material_id=? AND rr.quality_grade=?
           AND rr.fallback_status='waiting'
           AND rp.verification_status='verified' AND rp.pickup_available=TRUE`,
        [lot.material_id,lot.quality_grade]
      );
      const matchRadius = Number(process.env.RECYCLER_MATCH_RADIUS_KM || 50);
      for (const request of eligibleRequests) {
        if (request.latitude == null || request.longitude == null) continue;
        const distance = haversineKm(
          { latitude:lat,longitude:lon },
          { latitude:Number(request.latitude),longitude:Number(request.longitude) }
        );
        if (distance > matchRadius) continue;
        await conn.execute(
          `UPDATE recycler_requests SET cluster_id=?,available_qty_kg=? WHERE id=?`,
          [clusterId,total,request.id]
        );
        if (total >= Number(request.requested_qty_kg)) {
          await conn.execute(`UPDATE clusters SET status='offered' WHERE id=?`, [clusterId]);
          const [offer] = await conn.execute(
            `INSERT INTO recycler_offers
             (recycler_profile_id,cluster_id,recycler_request_id,rate_per_kg,terms,status)
             VALUES (?,?,?,?, 'Requested quantity reached; recycler acceptance required','pending')
             ON DUPLICATE KEY UPDATE
               recycler_request_id=VALUES(recycler_request_id),
               rate_per_kg=VALUES(rate_per_kg),
               terms=VALUES(terms),
               status=IF(status IN ('rejected','reassigned','collector_declined'),'pending',status),
               requested_at=CURRENT_TIMESTAMP`,
            [request.recycler_profile_id,clusterId,request.id,request.indicative_rate]
          );
          if (offer.affectedRows) {
            const message = `Your ${request.requested_qty_kg} kg requirement reached MOQ with ${total} kg collected.`;
            await conn.execute('INSERT INTO notifications (user_id,title,message,type) VALUES (?,?,?,?)',
              [request.user_id,'MOQ reached',message,'offer']);
            notifications.push({ userId:request.user_id,title:'MOQ reached',message,type:'offer' });
          }
        }
      }
      const [collectors] = clusterChanged ? await conn.execute(
        `SELECT DISTINCT l.collector_id FROM cluster_members cm JOIN waste_lots l ON l.id=cm.lot_id WHERE cm.cluster_id=?`,
        [clusterId]
      ) : [[]];
      for (const collector of collectors) {
        const message = `${total} kg of ${lot.material_name} has been pooled with compatible nearby lots.`;
        await conn.execute('INSERT INTO notifications (user_id,title,message,type) VALUES (?,?,?,?)',
          [collector.collector_id,'Cluster updated',message,'cluster']);
        notifications.push({ userId:collector.collector_id,title:'Cluster updated',message,type:'cluster' });
      }
      created++;
    }
    await conn.commit();
    for (const notification of notifications) {
      req.app.get('io')?.to(`user:${notification.userId}`).emit('notification', {
        title:notification.title,message:notification.message,type:notification.type
      });
    }
    res.json({ createdClusters: created });
  } catch (error) { await conn.rollback(); next(error); }
  finally { conn.release(); }
});

router.get('/clusters/mine', authenticate, authorize('collector'), async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT c.*,m.name material_name,
      (SELECT COUNT(*) FROM cluster_members cm JOIN waste_lots l ON l.id=cm.lot_id
       WHERE cm.cluster_id=c.id AND l.collector_id=?
         AND l.material_id=c.material_id AND l.quality_grade=c.quality_grade) collector_member_count,
      (SELECT COUNT(DISTINCT cm2.lot_id) FROM cluster_members cm2 JOIN waste_lots l2 ON l2.id=cm2.lot_id
       WHERE cm2.cluster_id=c.id AND l2.material_id=c.material_id
         AND l2.quality_grade=c.quality_grade AND l2.status IN ('available','clustered')) member_count,
      (SELECT rr.requested_qty_kg FROM recycler_requests rr
       JOIN recycler_profiles rp ON rp.id=rr.recycler_profile_id
       WHERE rr.cluster_id=c.id AND rr.material_id=c.material_id AND rr.quality_grade=c.quality_grade
         AND rr.fallback_status='waiting' AND rp.verification_status='verified'
       ORDER BY rr.requested_qty_kg ASC LIMIT 1) required_qty_kg,
      (SELECT rp.business_name FROM recycler_requests rr
       JOIN recycler_profiles rp ON rp.id=rr.recycler_profile_id
       WHERE rr.cluster_id=c.id AND rr.material_id=c.material_id AND rr.quality_grade=c.quality_grade
         AND rr.fallback_status='waiting' AND rp.verification_status='verified'
       ORDER BY rr.requested_qty_kg ASC LIMIT 1) recycler_business_name,
      (SELECT rm.indicative_rate FROM recycler_requests rr
       JOIN recycler_profiles rp ON rp.id=rr.recycler_profile_id
       JOIN recycler_materials rm ON rm.recycler_profile_id=rp.id
         AND rm.material_id=rr.material_id AND rm.accepted_grade=rr.quality_grade
       WHERE rr.cluster_id=c.id AND rr.material_id=c.material_id AND rr.quality_grade=c.quality_grade
         AND rr.fallback_status='waiting' AND rp.verification_status='verified'
       ORDER BY rr.requested_qty_kg ASC LIMIT 1) offered_rate
     FROM clusters c JOIN cluster_members cm ON cm.cluster_id=c.id JOIN waste_lots l ON l.id=cm.lot_id
     JOIN materials m ON m.id=c.material_id
     WHERE l.collector_id=? AND l.material_id=c.material_id
       AND l.quality_grade=c.quality_grade
     GROUP BY c.id,m.name
     ORDER BY c.created_at DESC`,
    [req.user.sub,req.user.sub]
  );
  res.json(rows);
});

router.get('/offers/mine', authenticate, authorize('collector'), async (req,res) => {
  const [rows] = await pool.execute(
    `SELECT o.*,c.total_weight_kg,c.quality_grade,m.name material_name,rp.business_name,
      c.status cluster_status
     FROM recycler_offers o JOIN clusters c ON c.id=o.cluster_id
     JOIN materials m ON m.id=c.material_id
     JOIN recycler_profiles rp ON rp.id=o.recycler_profile_id
     WHERE EXISTS (
       SELECT 1 FROM cluster_members cm JOIN waste_lots l ON l.id=cm.lot_id
       WHERE cm.cluster_id=c.id AND l.collector_id=?
     )
     ORDER BY o.requested_at DESC`,
    [req.user.sub]
  );
  res.json(rows);
});

router.get('/alternative-offers/mine', authenticate, authorize('collector'), async (req, res) => {
  const [rows] = await pool.execute(
    `SELECT o.*,c.total_weight_kg,c.quality_grade,m.name material_name,rp.business_name,
      (SELECT COUNT(DISTINCT l2.collector_id) FROM cluster_members cm2 JOIN waste_lots l2 ON l2.id=cm2.lot_id WHERE cm2.cluster_id=c.id) member_count,
      (SELECT COUNT(*) FROM offer_collector_confirmations occ WHERE occ.offer_id=o.id AND occ.decision='confirmed') confirmed_count,
      (SELECT decision FROM offer_collector_confirmations occ WHERE occ.offer_id=o.id AND occ.collector_user_id=? LIMIT 1) my_decision
     FROM recycler_offers o JOIN clusters c ON c.id=o.cluster_id
     JOIN materials m ON m.id=c.material_id
     JOIN recycler_profiles rp ON rp.id=o.recycler_profile_id
     WHERE EXISTS (SELECT 1 FROM cluster_members cm JOIN waste_lots l ON l.id=cm.lot_id
                   WHERE cm.cluster_id=c.id AND l.collector_id=?)
       AND o.status IN ('pending','accepted') AND o.terms LIKE 'Alternative recycler offer%'
     ORDER BY o.requested_at DESC`,
    [req.user.sub,req.user.sub]
  );
  res.json(rows);
});

router.post('/alternative-offers/:id/confirm', authenticate, authorize('collector'), async (req, res, next) => {
  const conn = await pool.getConnection();
  try {
    const decision = z.enum(['confirm','decline']).parse(req.body.decision);
    await conn.beginTransaction();
    const [offers] = await conn.execute(
      `SELECT o.*,c.id cluster_id,c.status cluster_status,c.reserved_recycler_profile_id
       FROM recycler_offers o JOIN clusters c ON c.id=o.cluster_id
       WHERE o.id=? AND o.terms LIKE 'Alternative recycler offer%'
         AND EXISTS (SELECT 1 FROM cluster_members cm JOIN waste_lots l ON l.id=cm.lot_id
                     WHERE cm.cluster_id=c.id AND l.collector_id=?)
       FOR UPDATE`,
      [req.params.id,req.user.sub]
    );
    const offer = offers[0];
    if (!offer) throw Object.assign(new Error('Alternative offer not found'), { status:404 });
    if (offer.status !== 'accepted' || offer.cluster_status !== 'reserved') {
      throw Object.assign(new Error('The alternative recycler must accept before collectors can confirm'), { status:409 });
    }
    await conn.execute(
      `INSERT INTO offer_collector_confirmations (offer_id,collector_user_id,decision)
       VALUES (?,?,?) ON DUPLICATE KEY UPDATE decision=VALUES(decision),updated_at=CURRENT_TIMESTAMP`,
      [offer.id,req.user.sub,decision === 'confirm'?'confirmed':'declined']
    );

    if (decision === 'decline') {
      await conn.execute(`UPDATE recycler_offers SET status='collector_declined' WHERE id=?`, [offer.id]);
      await conn.execute(
        `UPDATE clusters SET status='fallback',reserved_recycler_profile_id=NULL
         WHERE id=? AND status='reserved' AND reserved_recycler_profile_id=?`,
        [offer.cluster_id,offer.recycler_profile_id]
      );
      await conn.commit();
      return res.json({ message:'Alternative declined. The cluster remains pending for new matching.' });
    }

    const [counts] = await conn.execute(
      `SELECT COUNT(DISTINCT l.collector_id) member_count,
        (SELECT COUNT(*) FROM offer_collector_confirmations occ WHERE occ.offer_id=? AND occ.decision='confirmed') confirmed_count
       FROM cluster_members cm JOIN waste_lots l ON l.id=cm.lot_id WHERE cm.cluster_id=?`,
      [offer.id,offer.cluster_id]
    );
    if (Number(counts[0].confirmed_count) < Number(counts[0].member_count)) {
      await conn.commit();
      return res.json({
        message:'Your confirmation is recorded; waiting for the other cluster collectors.',
        confirmed:Number(counts[0].confirmed_count),
        required:Number(counts[0].member_count)
      });
    }

    await conn.execute(`UPDATE clusters SET status='accepted' WHERE id=? AND status='reserved'`, [offer.cluster_id]);
    await conn.execute(`UPDATE recycler_offers SET status='collector_confirmed' WHERE id=?`, [offer.id]);
    const pickupId = await createPickup(conn,offer.cluster_id,offer.recycler_profile_id);
    await conn.execute(
      `UPDATE recycler_offers SET status='reassigned' WHERE cluster_id=? AND id<>? AND status='pending'`,
      [offer.cluster_id,offer.id]
    );
    await conn.commit();
    res.json({ message:'All collectors confirmed. The recycler can now schedule the pickup.',pickupId });
  } catch (error) {
    await conn.rollback();
    if (error?.issues) return res.status(400).json({ message:error.issues[0].message });
    next(error);
  } finally { conn.release(); }
});

router.get('/notifications', authenticate, async (req, res) => {
  const [rows] = await pool.execute('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 100',[req.user.sub]);
  res.json(rows);
});

router.post('/notifications/read', authenticate, async (req,res) => {
  await pool.execute('UPDATE notifications SET is_read=TRUE WHERE user_id=?',[req.user.sub]);
  res.json({ message:'Notifications marked as read' });
});

module.exports = router;

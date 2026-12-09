const express = require('express');
const { z } = require('zod');
const pool = require('../config/db');
const upload = require('../middleware/upload');
const { authenticate, authorize } = require('../middleware/auth');
const { uploadImage } = require('../utils/cloudinary');
const { haversineKm } = require('../utils/geo');
const { eligibleClusterQuantitySql } = require('../utils/clusterQuantity');
const { createPickup } = require('../utils/pickup');
const {
  decryptHandoverToken,
  encryptHandoverToken,
  generateHandoverToken,
  hashHandoverToken
} = require('../utils/handoverToken');

const router = express.Router();

async function profileFor(userId) {
  const [rows] = await pool.execute('SELECT * FROM recycler_profiles WHERE user_id=? LIMIT 1', [userId]);
  return rows[0];
}

async function notify(userId, title, message, type = 'info', io) {
  await pool.execute('INSERT INTO notifications (user_id,title,message,type) VALUES (?,?,?,?)', [userId,title,message,type]);
  io?.to(`user:${userId}`).emit('notification', { title,message,type });
}

function logAcceptanceCheck(context) {
  console.info('[offer-acceptance-check]', JSON.stringify(context));
}

router.get('/profile', authenticate, authorize('recycler'), async (req,res) => {
  res.json(await profileFor(req.user.sub));
});

router.put('/profile', authenticate, authorize('recycler'), async (req,res,next) => {
  try {
    const body = z.object({
      businessName:z.string().min(2).max(180),
      registrationNumber:z.string().max(100).optional(),
      address:z.string().max(255).optional(),
      latitude:z.coerce.number().min(-90).max(90).optional(),
      longitude:z.coerce.number().min(-180).max(180).optional(),
      moqKg:z.union([z.coerce.number().positive(), z.literal('')]).optional(),
      pickupAvailable:z.boolean()
    }).parse(req.body);
    const moqKg = body.moqKg === '' || body.moqKg === undefined ? null : body.moqKg;
    await pool.execute(
      `UPDATE recycler_profiles SET business_name=?,registration_number=?,address=?,latitude=?,longitude=?,moq_kg=?,pickup_available=? WHERE user_id=?`,
      [body.businessName,body.registrationNumber||null,body.address||null,body.latitude??null,body.longitude??null,moqKg,body.pickupAvailable,req.user.sub]
    );
    res.json({ message:'Recycler profile updated' });
  } catch (error) {
    if (error?.issues) return res.status(400).json({ message:error.issues[0].message });
    next(error);
  }
});

router.get('/materials', authenticate, authorize('recycler'), async (req,res) => {
  const profile = await profileFor(req.user.sub);
  const [rows] = await pool.execute(
    `SELECT m.id,m.name,m.category,m.regulated,rm.accepted_grade,rm.indicative_rate
     FROM materials m LEFT JOIN recycler_materials rm
       ON rm.material_id=m.id AND rm.recycler_profile_id=?
     ORDER BY m.category,m.name`,
    [profile.id]
  );
  res.json(rows);
});

router.put('/materials', authenticate, authorize('recycler'), async (req,res,next) => {
  const conn = await pool.getConnection();
  try {
    const body = z.object({
      materials:z.array(z.object({
        materialId:z.number().int().positive(),
        acceptedGrade:z.string().min(1).max(80),
        indicativeRate:z.number().positive()
      })).max(50)
    }).parse(req.body);
    const profile = await profileFor(req.user.sub);
    if (!profile) return res.status(404).json({ message:'Recycler profile not found' });
    await conn.beginTransaction();
    await conn.execute('DELETE FROM recycler_materials WHERE recycler_profile_id=?', [profile.id]);
    for (const material of body.materials) {
      await conn.execute(
        `INSERT INTO recycler_materials (recycler_profile_id,material_id,accepted_grade,indicative_rate) VALUES (?,?,?,?)`,
        [profile.id,material.materialId,material.acceptedGrade,material.indicativeRate]
      );
    }
    await conn.commit();
    res.json({ message:'Accepted materials and rates saved', count:body.materials.length });
  } catch (error) {
    await conn.rollback();
    if (error?.issues) return res.status(400).json({ message:error.issues[0].message });
    next(error);
  } finally { conn.release(); }
});

router.get('/documents', authenticate, authorize('recycler'), async (req,res) => {
  const profile = await profileFor(req.user.sub);
  const [rows] = await pool.execute(
    'SELECT id,document_type,file_url,review_status,created_at FROM recycler_documents WHERE recycler_profile_id=? ORDER BY created_at DESC',
    [profile.id]
  );
  res.json(rows);
});

router.post('/documents', authenticate, authorize('recycler'), upload.single('document'), async (req,res,next) => {
  try {
    if (!req.file) return res.status(400).json({ message:'A document image is required' });
    const body = z.object({ documentType:z.string().min(2).max(80) }).parse(req.body);
    const profile = await profileFor(req.user.sub);
    const image = await uploadImage(req.file, 'ewaylink/recycler-documents');
    const [result] = await pool.execute(
      `INSERT INTO recycler_documents (recycler_profile_id,document_type,file_url,public_id) VALUES (?,?,?,?)`,
      [profile.id,body.documentType,image.url,image.publicId]
    );
    res.status(201).json({ id:result.insertId,fileUrl:image.url,reviewStatus:'pending' });
  } catch (error) {
    if (error?.issues) return res.status(400).json({ message:error.issues[0].message });
    next(error);
  }
});

router.get('/offers', authenticate, authorize('recycler'), async (req,res) => {
  const profile = await profileFor(req.user.sub);
  if (!profile) return res.json([]);
  const eligibleQuantity = eligibleClusterQuantitySql('c', 'rr', true);
  const [rows] = await pool.execute(
    `SELECT matched.*,
            GREATEST(0,matched.requested_qty_kg-matched.eligible_quantity_kg) remaining_qty_kg,
            LEAST(100,(matched.eligible_quantity_kg/NULLIF(matched.requested_qty_kg,0))*100) progress_percent,
            IF(matched.eligible_quantity_kg>=matched.requested_qty_kg,'MOQ Reached','Collecting') progress_status
     FROM (
       SELECT c.id cluster_id,rr.id recycler_request_id,rr.requested_qty_kg,
              rr.available_qty_kg,rr.quality_grade,m.name material_name,
              c.total_weight_kg cached_total_weight_kg,${eligibleQuantity} eligible_quantity_kg,
              ${eligibleQuantity} total_weight_kg,c.status cluster_status,c.latitude,c.longitude,
              c.reserved_recycler_profile_id,rm.indicative_rate rate_per_kg,
              (c.reserved_recycler_profile_id IS NULL OR c.reserved_recycler_profile_id=rr.recycler_profile_id) can_accept_cluster,
              o.id,o.status,
              (SELECT COUNT(DISTINCT cm.lot_id) FROM cluster_members cm JOIN waste_lots l ON l.id=cm.lot_id
               WHERE cm.cluster_id=c.id AND c.material_id=rr.material_id
                 AND c.quality_grade=rr.quality_grade
                 AND l.material_id=rr.material_id AND l.quality_grade=rr.quality_grade
                 AND NOT EXISTS (
                   SELECT 1 FROM cluster_members incompatible_cm
                   JOIN waste_lots incompatible_l ON incompatible_l.id=incompatible_cm.lot_id
                   WHERE incompatible_cm.cluster_id=c.id
                     AND (incompatible_l.material_id<>c.material_id
                       OR incompatible_l.quality_grade<>c.quality_grade)
                 )
                 AND (l.status IN ('available','clustered')
                   OR (l.status='reserved' AND c.reserved_recycler_profile_id=rr.recycler_profile_id))) collector_count
       FROM recycler_requests rr
       JOIN clusters c ON c.id=rr.cluster_id AND c.material_id=rr.material_id
         AND c.quality_grade=rr.quality_grade
       JOIN materials m ON m.id=rr.material_id
       JOIN recycler_profiles rp ON rp.id=rr.recycler_profile_id
       JOIN recycler_materials rm ON rm.recycler_profile_id=rp.id
         AND rm.material_id=rr.material_id AND rm.accepted_grade=rr.quality_grade
       LEFT JOIN recycler_offers o ON o.recycler_request_id=rr.id
       WHERE rr.recycler_profile_id=? AND rr.fallback_status IN ('waiting','accepted','alternative_offered')
         AND rp.verification_status='verified'
         AND NOT EXISTS (
           SELECT 1 FROM cluster_members incompatible_cm
           JOIN waste_lots incompatible_l ON incompatible_l.id=incompatible_cm.lot_id
           WHERE incompatible_cm.cluster_id=c.id
             AND (incompatible_l.material_id<>c.material_id
               OR incompatible_l.quality_grade<>c.quality_grade)
         )
     ) matched
     ORDER BY matched.recycler_request_id DESC`,
    [profile.id, profile.id, profile.id]
  );
  res.json(rows);
});

router.post('/offers/:id/respond', authenticate, authorize('recycler'), async (req,res,next) => {
  const conn = await pool.getConnection();
  const debug = {
    clusterId:null,offerId:req.params.id,recyclerId:null,requirementId:null,
    clusterStatus:null,offerStatus:null,requiredMoq:null,
    calculatedEligibleQuantityKg:null,reservationOwner:null
  };
  const reject = (message, status = 409) => {
    logAcceptanceCheck({ ...debug, decision:'rejected', reason:message });
    throw Object.assign(new Error(message), { status });
  };
  try {
    const status = z.enum(['accepted','rejected']).parse(req.body.status);
    await conn.beginTransaction();
    const [profiles] = await conn.execute(
      'SELECT * FROM recycler_profiles WHERE user_id=? FOR UPDATE',
      [req.user.sub]
    );
    const profile = profiles[0];
    debug.recyclerId=profile?.id||null;
    if (!profile) throw Object.assign(new Error('Recycler profile not found'), { status:404 });
    if (profile.verification_status !== 'verified') throw Object.assign(new Error('Only verified recyclers can respond to offers'), { status:403 });

    const [offers] = await conn.execute(
      'SELECT * FROM recycler_offers WHERE id=? AND recycler_profile_id=? FOR UPDATE',
      [req.params.id,profile.id]
    );
    const offer = offers[0];
    if (!offer) throw Object.assign(new Error('Offer not found'), { status:404 });
    debug.clusterId=offer.cluster_id;
    debug.requirementId=offer.recycler_request_id;
    debug.offerStatus=offer.status;
    if (status === 'rejected') {
      if (offer.status !== 'pending') reject('This offer is no longer available');
      await conn.execute(`UPDATE recycler_offers SET status='rejected',responded_at=CURRENT_TIMESTAMP WHERE id=?`, [offer.id]);
      await conn.commit();
      return res.json({ message:'Offer rejected' });
    }

    const [clusters] = await conn.execute(
      `SELECT c.* FROM clusters c WHERE c.id=? FOR UPDATE`,
      [offer.cluster_id]
    );
    const cluster = clusters[0];
    if (!cluster) reject('This cluster no longer exists');
    debug.clusterStatus=cluster.status;
    debug.reservationOwner=cluster.reserved_recycler_profile_id;
    const isAlternative=String(offer.terms||'').startsWith('Alternative recycler offer');

    if (['accepted','collector_confirmed'].includes(offer.status)) {
      if (Number(cluster.reserved_recycler_profile_id)===Number(profile.id) && isAlternative && cluster.status==='reserved') {
        await conn.commit();
        return res.json({ message:'Recycler accepted. Waiting for all cluster collectors to confirm.' });
      }
      if (Number(cluster.reserved_recycler_profile_id)===Number(profile.id) && cluster.status==='accepted') {
        const [pickups]=await conn.execute(
          `SELECT id FROM pickups WHERE cluster_id=? AND recycler_profile_id=? AND status<>'cancelled'
           ORDER BY id LIMIT 1 FOR UPDATE`,
          [cluster.id,profile.id]
        );
        if (pickups[0]) {
          await conn.commit();
          return res.json({ message:'Offer was already accepted',pickupId:pickups[0].id });
        }
      }
      reject('This offer is no longer available');
    }
    if (offer.status !== 'pending') reject('This offer is no longer available');
    if (!profile.pickup_available) reject('Recycler pickup is currently unavailable',403);
    if (isAlternative) {
      if (cluster.status!=='fallback' ||
          (cluster.reserved_recycler_profile_id &&
           Number(cluster.reserved_recycler_profile_id)!==Number(profile.id))) {
        reject('This alternative offer is no longer available');
      }
    } else {
      const availableStatuses=['forming','eligible','offered','fallback'];
      const reservedForThisRecycler=cluster.status==='reserved' &&
        Number(cluster.reserved_recycler_profile_id)===Number(profile.id);
      if ((!availableStatuses.includes(cluster.status) && !reservedForThisRecycler) ||
          (cluster.reserved_recycler_profile_id &&
           Number(cluster.reserved_recycler_profile_id)!==Number(profile.id))) {
        reject('This cluster has already been reserved or is unavailable');
      }
    }
    const [existingPickups]=await conn.execute(
      `SELECT id FROM pickups WHERE cluster_id=? AND status<>'cancelled' LIMIT 1 FOR UPDATE`,
      [cluster.id]
    );
    if (existingPickups.length) reject('A pickup already exists for this cluster');

    let requirement=null;
    if (offer.recycler_request_id) {
      const [requests]=await conn.execute(
        `SELECT * FROM recycler_requests
         WHERE id=? AND recycler_profile_id=? AND cluster_id=? FOR UPDATE`,
        [offer.recycler_request_id,profile.id,cluster.id]
      );
      requirement=requests[0]||null;
      if (!requirement) reject('The linked recycler requirement is no longer available');
    } else if (!isAlternative) {
      const [requests]=await conn.execute(
        `SELECT * FROM recycler_requests
         WHERE recycler_profile_id=? AND cluster_id=? AND material_id=? AND quality_grade=?
           AND fallback_status IN ('waiting','accepted','alternative_offered','fallback_pending')
         ORDER BY id LIMIT 2 FOR UPDATE`,
        [profile.id,cluster.id,cluster.material_id,cluster.quality_grade]
      );
      if (requests.length===1) {
        requirement=requests[0];
        await conn.execute('UPDATE recycler_offers SET recycler_request_id=? WHERE id=?', [requirement.id,offer.id]);
        debug.requirementId=requirement.id;
      } else if (requests.length>1) {
        reject('This offer is not linked to one unambiguous active requirement');
      }
    }

    const [quantityRows]=await conn.execute(
      `SELECT ${eligibleClusterQuantitySql('c','rr',true)} eligible_quantity_kg,
              (SELECT COUNT(DISTINCT cm.lot_id) FROM cluster_members cm
               JOIN waste_lots l ON l.id=cm.lot_id
               WHERE cm.cluster_id=c.id AND l.material_id=rr.material_id
                 AND l.quality_grade=rr.quality_grade
                 AND NOT EXISTS (
                   SELECT 1 FROM cluster_members incompatible_cm
                   JOIN waste_lots incompatible_l ON incompatible_l.id=incompatible_cm.lot_id
                   WHERE incompatible_cm.cluster_id=c.id
                     AND (incompatible_l.material_id<>c.material_id
                       OR incompatible_l.quality_grade<>c.quality_grade)
                 )
                 AND (l.status IN ('available','clustered')
                   OR (l.status='reserved' AND c.reserved_recycler_profile_id=rr.recycler_profile_id))) eligible_lot_count
       FROM clusters c JOIN (
         SELECT ? recycler_profile_id,? material_id,? quality_grade
       ) rr
       WHERE c.id=? AND c.material_id=rr.material_id AND c.quality_grade=rr.quality_grade
       FOR UPDATE`,
      [profile.id,profile.id,
       requirement?.material_id || cluster.material_id,
       requirement?.quality_grade || cluster.quality_grade,
       cluster.id]
    );
    const eligibleQuantity=Number(quantityRows[0]?.eligible_quantity_kg||0);
    const requiredMoq=requirement?Number(requirement.requested_qty_kg):Number(profile.moq_kg||0);
    debug.requiredMoq=requiredMoq||null;
    debug.calculatedEligibleQuantityKg=eligibleQuantity;
    logAcceptanceCheck({
      ...debug,eligibleLotCount:Number(quantityRows[0]?.eligible_lot_count||0),
      decision:'evaluated'
    });

    if (requirement) {
      if (!['waiting','accepted','alternative_offered','fallback_pending'].includes(requirement.fallback_status)) {
        reject('The linked recycler requirement is no longer active');
      }
      if (Number(requirement.material_id)!==Number(cluster.material_id) ||
          requirement.quality_grade!==cluster.quality_grade) {
        reject('The linked requirement does not match this cluster');
      }
    }
    const [acceptedMaterial]=await conn.execute(
      `SELECT 1 FROM recycler_materials
       WHERE recycler_profile_id=? AND material_id=? AND accepted_grade=? LIMIT 1`,
      [profile.id,cluster.material_id,cluster.quality_grade]
    );
    if (!acceptedMaterial.length) reject('Recycler no longer accepts this material and quality');
    if (requiredMoq<=0) {
      reject('No active recycler requirement or profile MOQ is linked to this offer');
    }
    if (eligibleQuantity<requiredMoq) reject('This cluster has not reached the required MOQ');

    if (isAlternative) {
      await conn.execute(
        `UPDATE clusters SET status='reserved',reserved_recycler_profile_id=? WHERE id=?`,
        [profile.id,cluster.id]
      );
      await conn.execute(`UPDATE recycler_offers SET status='accepted',responded_at=CURRENT_TIMESTAMP WHERE id=?`, [offer.id]);
      await conn.execute(
        `UPDATE recycler_offers SET status='reassigned' WHERE cluster_id=? AND id<>? AND status='pending'`,
        [cluster.id,offer.id]
      );
      await conn.execute(
        `UPDATE recycler_requests SET fallback_status='cancelled'
         WHERE cluster_id=? AND fallback_status IN ('waiting','fallback_pending','accepted','alternative_offered')`,
        [cluster.id]
      );
      const [collectors] = await conn.execute(
        `SELECT DISTINCT l.collector_id FROM cluster_members cm
         JOIN waste_lots l ON l.id=cm.lot_id WHERE cm.cluster_id=?`,
        [cluster.id]
      );
      await conn.commit();
      for (const collector of collectors) {
        await notify(collector.collector_id,'Alternative recycler accepted',
          `A recycler accepted the alternative offer at ₹${offer.rate_per_kg}/kg. Confirm before pickup is scheduled.`,
          'offer',req.app.get('io'));
      }
      return res.json({ message:'Recycler accepted. Waiting for all cluster collectors to confirm.' });
    }

    await conn.execute(
      `UPDATE clusters SET status='accepted',reserved_recycler_profile_id=? WHERE id=?`,
      [profile.id,cluster.id]
    );
    await conn.execute(`UPDATE recycler_offers SET status='accepted',responded_at=CURRENT_TIMESTAMP WHERE id=?`, [offer.id]);
    await conn.execute(
      `UPDATE recycler_offers SET status='reassigned' WHERE cluster_id=? AND id<>? AND status='pending'`,
      [cluster.id,offer.id]
    );
    if (requirement) {
      await conn.execute(
        `UPDATE recycler_requests SET fallback_status='accepted',available_qty_kg=? WHERE id=?`,
        [eligibleQuantity,requirement.id]
      );
      await conn.execute(
        `UPDATE recycler_requests SET fallback_status='cancelled'
         WHERE cluster_id=? AND id<>? AND fallback_status IN ('waiting','fallback_pending','accepted','alternative_offered')`,
        [cluster.id,requirement.id]
      );
    }
    const pickupId = await createPickup(conn,cluster.id,profile.id);
    await conn.commit();
    res.json({ message:'Offer accepted. Schedule the pickup to generate collector handover tokens.', pickupId });
  } catch (error) {
    await conn.rollback();
    if (error?.issues) return res.status(400).json({ message:error.issues[0].message });
    next(error);
  } finally { conn.release(); }
});


router.post('/requirements', authenticate, authorize('recycler'), async (req,res,next) => {
  const conn = await pool.getConnection();
  try {
    const body = z.object({
      materialId:z.number().int().positive(),
      qualityGrade:z.string().min(1).max(80),
      requestedQtyKg:z.number().positive(),
      deadlineDays:z.number().int().min(1).max(365).default(10),
      clusterId:z.number().int().positive().optional()
    }).parse(req.body);

    const profile = await profileFor(req.user.sub);

    if (!profile) {
      return res.status(404).json({ message:'Recycler profile not found' });
    }

    if (profile.verification_status !== 'verified') {
      return res.status(403).json({
        message:'Only verified recyclers can submit material requirements'
      });
    }

    await conn.beginTransaction();
    const [lockedProfiles] = await conn.execute(
      'SELECT id FROM recycler_profiles WHERE id=? FOR UPDATE',
      [profile.id]
    );
    if (!lockedProfiles.length) {
      throw Object.assign(new Error('Recycler profile not found'), { status:404 });
    }

    const [acceptedMaterial] = await conn.execute(
      `SELECT 1 FROM recycler_materials
       WHERE recycler_profile_id=? AND material_id=? AND accepted_grade=? LIMIT 1`,
      [profile.id,body.materialId,body.qualityGrade]
    );

    if (!acceptedMaterial.length) {
      throw Object.assign(
        new Error('Add this material and quality grade to your accepted materials first'),
        { status:409 }
      );
    }

let clusterId = body.clusterId ? Number(body.clusterId) : null;

if (clusterId) {
  const [matching] = await conn.execute(
    `SELECT c.id
     FROM clusters c
     WHERE c.id = ?
       AND c.material_id = ?
       AND c.quality_grade = ?
       AND c.status IN ('forming', 'eligible', 'offered')
       AND NOT EXISTS (
         SELECT 1
         FROM cluster_members incompatible_cm
         JOIN waste_lots incompatible_l ON incompatible_l.id=incompatible_cm.lot_id
         JOIN clusters incompatible_c ON incompatible_c.id=incompatible_cm.cluster_id
         WHERE incompatible_cm.cluster_id=c.id
           AND (incompatible_l.material_id<>incompatible_c.material_id
             OR incompatible_l.quality_grade<>incompatible_c.quality_grade)
       )
       AND EXISTS (
         SELECT 1
         FROM cluster_members cm
         JOIN waste_lots l ON l.id = cm.lot_id
         WHERE cm.cluster_id = c.id
           AND l.material_id = ?
           AND l.quality_grade = c.quality_grade
           AND (
             l.status IN ('available', 'clustered')
             OR (
               l.status = 'reserved'
               AND c.reserved_recycler_profile_id = ?
             )
           )
       )
     FOR UPDATE`,
    [clusterId,body.materialId,body.qualityGrade,body.materialId,profile.id]
  );

  if (!matching.length) {
    throw Object.assign(
      new Error('Selected cluster does not match the requested material and quality.'),
      { status:409 }
    );
  }
} else {
  const [matching] = await conn.execute(
    `SELECT c.id
     FROM clusters c
     JOIN (
       SELECT
         ? AS recycler_profile_id,
         ? AS material_id,
         ? AS quality_grade
     ) rr
     WHERE c.material_id=rr.material_id
       AND c.quality_grade = rr.quality_grade
       AND c.status IN ('forming', 'eligible', 'offered')
       AND NOT EXISTS (
         SELECT 1
         FROM cluster_members incompatible_cm
         JOIN waste_lots incompatible_l ON incompatible_l.id=incompatible_cm.lot_id
         JOIN clusters incompatible_c ON incompatible_c.id=incompatible_cm.cluster_id
         WHERE incompatible_cm.cluster_id=c.id
           AND (incompatible_l.material_id<>incompatible_c.material_id
             OR incompatible_l.quality_grade<>incompatible_c.quality_grade)
       )
       AND EXISTS (
         SELECT 1
         FROM cluster_members cm
         JOIN waste_lots l ON l.id = cm.lot_id
         WHERE cm.cluster_id = c.id
           AND l.material_id = rr.material_id
           AND l.quality_grade = rr.quality_grade
           AND (
             l.status IN ('available', 'clustered')
             OR (
               l.status = 'reserved'
               AND c.reserved_recycler_profile_id = rr.recycler_profile_id
             )
           )
       )
     ORDER BY ${eligibleClusterQuantitySql('c', 'rr', true)} DESC
     LIMIT 1
     FOR UPDATE`,
    [profile.id, body.materialId, body.qualityGrade, profile.id]
  );

  clusterId = matching[0]?.id || null;
}

    const [existingRequests] = await conn.execute(
      `SELECT id,cluster_id FROM recycler_requests
       WHERE recycler_profile_id=? AND material_id=? AND quality_grade=?
         AND requested_qty_kg=? AND cluster_id <=> ?
         AND fallback_status IN ('waiting','fallback_pending','continued','alternative_offered')
       ORDER BY id LIMIT 1 FOR UPDATE`,
      [profile.id,body.materialId,body.qualityGrade,body.requestedQtyKg,clusterId]
    );
    if (existingRequests[0]) {
      await conn.commit();
      return res.json({
        id:existingRequests[0].id,
        clusterId:existingRequests[0].cluster_id,
        message:'An equivalent active requirement already exists',
        idempotent:true
      });
    }

    const [result] = await conn.execute(
      `INSERT INTO recycler_requests
       (recycler_profile_id,cluster_id,material_id,quality_grade,
        requested_qty_kg,available_qty_kg,deadline_at,fallback_status)
       VALUES (
         ?,?,?,?,?,
         COALESCE((SELECT total_weight_kg FROM clusters WHERE id=?),0),
         DATE_ADD(NOW(),INTERVAL ? DAY),
         'waiting'
       )`,
      [
        profile.id,
        clusterId,
        body.materialId,
        body.qualityGrade,
        body.requestedQtyKg,
        clusterId,
        body.deadlineDays
      ]
    );

    if (clusterId) {
      const [clusterRows] = await conn.execute(
        `SELECT ${eligibleClusterQuantitySql('c', 'rr', true)} eligible_quantity_kg
         FROM clusters c
         JOIN recycler_requests rr ON rr.id=? AND rr.cluster_id=c.id
         WHERE c.id=? AND c.material_id=rr.material_id
           AND c.quality_grade=rr.quality_grade
         FOR UPDATE`,
        [profile.id,result.insertId,clusterId]
      );

      const collected = Number(
        clusterRows[0]?.eligible_quantity_kg || 0
      );

      await conn.execute(
        'UPDATE recycler_requests SET available_qty_kg=? WHERE id=?',
        [collected,result.insertId]
      );

      if (collected >= body.requestedQtyKg) {
        const [rates] = await conn.execute(
          `SELECT indicative_rate FROM recycler_materials
           WHERE recycler_profile_id=? AND material_id=? AND accepted_grade=? LIMIT 1`,
          [profile.id,body.materialId,body.qualityGrade]
        );

        if (rates[0]) {
          await conn.execute(
            `UPDATE clusters SET status='offered'
             WHERE id=? AND status IN ('forming','eligible','offered')`,
            [clusterId]
          );

          await conn.execute(
            `INSERT INTO recycler_offers
             (recycler_profile_id,cluster_id,recycler_request_id,
              rate_per_kg,terms,status)
             VALUES (
               ?,?,?,?,
               'Requested quantity reached; recycler acceptance required',
               'pending'
             )
             ON DUPLICATE KEY UPDATE
               recycler_request_id=VALUES(recycler_request_id),
               rate_per_kg=VALUES(rate_per_kg),
               terms=VALUES(terms),
               status='pending',
               requested_at=CURRENT_TIMESTAMP`,
            [
              profile.id,
              clusterId,
              result.insertId,
              rates[0].indicative_rate
            ]
          );
        }
      }
    }

    await conn.commit();

    res.status(201).json({
      id:result.insertId,
      clusterId,
      message:'Material requirement created'
    });

  } catch (error) {
    await conn.rollback();

    if (error?.issues) {
      return res.status(400).json({
        message:error.issues[0].message
      });
    }

    next(error);

  } finally {
    conn.release();
  }
});

router.get('/requirements', authenticate, authorize('recycler'), async (req,res) => {
  const profile = await profileFor(req.user.sub);
  if (!profile) return res.json([]);
  const eligibleQuantity = eligibleClusterQuantitySql('c', 'rr', true);
  const [rows] = await pool.execute(
    `SELECT rr.*,m.name material_name,c.id cluster_id,
            ${eligibleQuantity} collected_qty_kg,
            GREATEST(0,rr.requested_qty_kg-${eligibleQuantity}) remaining_qty_kg,
            LEAST(100,(${eligibleQuantity}/NULLIF(rr.requested_qty_kg,0))*100) progress_percent,
            (SELECT COUNT(DISTINCT cm.lot_id) FROM cluster_members cm JOIN waste_lots l ON l.id=cm.lot_id
             WHERE cm.cluster_id=c.id AND c.material_id=rr.material_id
               AND c.quality_grade=rr.quality_grade
               AND l.material_id=rr.material_id AND l.quality_grade=rr.quality_grade
               AND NOT EXISTS (
                 SELECT 1 FROM cluster_members incompatible_cm
                 JOIN waste_lots incompatible_l ON incompatible_l.id=incompatible_cm.lot_id
                 WHERE incompatible_cm.cluster_id=c.id
                   AND (incompatible_l.material_id<>c.material_id
                     OR incompatible_l.quality_grade<>c.quality_grade)
               )
               AND (l.status IN ('available','clustered')
                 OR (l.status='reserved' AND c.reserved_recycler_profile_id=rr.recycler_profile_id))) collector_count,
            rm.indicative_rate rate_per_kg
     FROM recycler_requests rr
     JOIN materials m ON m.id=rr.material_id
     LEFT JOIN clusters c ON c.id=rr.cluster_id AND c.material_id=rr.material_id
       AND c.quality_grade=rr.quality_grade
     LEFT JOIN recycler_materials rm ON rm.recycler_profile_id=rr.recycler_profile_id
       AND rm.material_id=rr.material_id AND rm.accepted_grade=rr.quality_grade
     WHERE rr.recycler_profile_id=? ORDER BY rr.created_at DESC`,
    [profile.id,profile.id,profile.id,profile.id]
  );
  res.json(rows);
});

router.get('/requirements/:id/history', authenticate, authorize('recycler'), async (req,res) => {
  const profile = await profileFor(req.user.sub);
  const [rows] = await pool.execute(
    `SELECT fd.* FROM fallback_decisions fd
     JOIN recycler_requests rr ON rr.id=fd.recycler_request_id
     WHERE rr.id=? AND rr.recycler_profile_id=? ORDER BY fd.created_at`,
    [req.params.id,profile.id]
  );
  res.json(rows);
});

router.post('/requirements/:id/decision', authenticate, authorize('recycler'), async (req,res,next) => {
  const conn = await pool.getConnection();
  try {
    const decision = z.enum(['continue','close']).parse(req.body.decision);
    const profile = await profileFor(req.user.sub);
    await conn.beginTransaction();
    const [requests] = await conn.execute(
      'SELECT * FROM recycler_requests WHERE id=? AND recycler_profile_id=? FOR UPDATE',
      [req.params.id,profile.id]
    );
    const request = requests[0];
    if (!request) throw Object.assign(new Error('Request not found'), { status:404 });
    if (request.fallback_status !== 'fallback_pending') {
      throw Object.assign(new Error('This request is not waiting for a fallback decision'), { status:409 });
    }
    const extensionDays = Number(process.env.FALLBACK_EXTENSION_DAYS || 7);
    if (decision === 'continue') {
      await conn.execute(
        `UPDATE recycler_requests
         SET fallback_status='waiting',extension_deadline_at=DATE_ADD(NOW(),INTERVAL ? DAY),
             deadline_at=DATE_ADD(NOW(),INTERVAL ? DAY)
         WHERE id=?`,
        [extensionDays,extensionDays,request.id]
      );
      if (request.cluster_id) {
        await conn.execute(
          `UPDATE waste_lots l
           JOIN cluster_members cm ON cm.lot_id=l.id
           JOIN clusters c ON c.id=cm.cluster_id
           SET l.status='clustered'
           WHERE c.id=? AND c.status='reserved' AND c.reserved_recycler_profile_id=?
             AND l.material_id=c.material_id AND l.quality_grade=c.quality_grade
             AND l.status='reserved'`,
          [request.cluster_id,profile.id]
        );
        await conn.execute(
          `UPDATE clusters SET status='offered',reserved_recycler_profile_id=NULL
           WHERE id=? AND status='reserved' AND reserved_recycler_profile_id=?`,
          [request.cluster_id,profile.id]
        );
      }
      await conn.execute(
        `INSERT INTO fallback_decisions (recycler_request_id,decision,available_qty_kg,actor_user_id)
         VALUES (?,'continue',?,?)`,
        [request.id,request.available_qty_kg,req.user.sub]
      );
      await conn.commit();
      return res.json({ message:`Reservation extended by ${extensionDays} days`, extensionDays });
    }

    await conn.execute(`UPDATE recycler_requests SET fallback_status='closed' WHERE id=?`, [request.id]);
    await conn.execute(
      `INSERT INTO fallback_decisions (recycler_request_id,decision,available_qty_kg,actor_user_id)
       VALUES (?,'close',?,?)`,
      [request.id,request.available_qty_kg,req.user.sub]
    );
    if (!request.cluster_id) {
      await conn.execute(
        `INSERT INTO fallback_decisions (recycler_request_id,decision,available_qty_kg,notes)
         VALUES (?,'no_alternative',0,'No compatible cluster was associated with this request')`,
        [request.id]
      );
      await conn.commit();
      return res.json({ message:'Request closed; no compatible cluster was available for alternative matching' });
    }

    const [clusterRows] = await conn.execute(
      `SELECT c.* FROM clusters c WHERE c.id=? FOR UPDATE`,
      [request.cluster_id]
    );
    const cluster = clusterRows[0];
    if (!cluster) throw Object.assign(new Error('Associated cluster no longer exists'), { status:409 });
    if (Number(cluster.material_id)!==Number(request.material_id) ||
        cluster.quality_grade!==request.quality_grade) {
      throw Object.assign(new Error('The associated cluster no longer matches this requirement'), { status:409 });
    }
    const [activePickups]=await conn.execute(
      `SELECT id FROM pickups WHERE cluster_id=? AND status<>'cancelled' LIMIT 1 FOR UPDATE`,
      [cluster.id]
    );
    if (['accepted','completed','cancelled'].includes(cluster.status) || activePickups.length ||
        (cluster.status==='reserved' && Number(cluster.reserved_recycler_profile_id)!==Number(profile.id))) {
      throw Object.assign(new Error('This cluster is already reserved or has an active pickup'), { status:409 });
    }
    if (cluster.status==='reserved' &&
        Number(cluster.reserved_recycler_profile_id)===Number(profile.id)) {
      await conn.execute(
        `UPDATE waste_lots l
         JOIN cluster_members cm ON cm.lot_id=l.id
         SET l.status='clustered'
         WHERE cm.cluster_id=? AND l.material_id=? AND l.quality_grade=?
           AND l.status='reserved'`,
        [cluster.id,cluster.material_id,cluster.quality_grade]
      );
    }
    await conn.execute(
      `UPDATE clusters SET status='fallback',reserved_recycler_profile_id=NULL WHERE id=?`,
      [cluster.id]
    );
    const [quantityRows]=await conn.execute(
       `SELECT ${eligibleClusterQuantitySql('c', 'rr', true)} eligible_quantity_kg
        FROM clusters c JOIN recycler_requests rr ON rr.id=?
        WHERE c.id=? AND c.material_id=rr.material_id
          AND c.quality_grade=rr.quality_grade`,
       [profile.id,request.id,cluster.id]
    );
    const eligibleQuantity=Number(quantityRows[0]?.eligible_quantity_kg||0);
    await conn.execute(
      `UPDATE recycler_offers SET status='reassigned'
       WHERE cluster_id=? AND status='pending'`,
      [cluster.id]
    );
    const [alternatives] = await conn.execute(
      `SELECT rp.id,rp.user_id,rp.moq_kg,rp.latitude,rp.longitude,rm.indicative_rate
       FROM recycler_profiles rp
       JOIN recycler_materials rm ON rm.recycler_profile_id=rp.id
       WHERE rp.verification_status='verified' AND rp.pickup_available=TRUE
         AND rm.material_id=? AND rm.accepted_grade=? AND rp.id<>?
         AND rp.latitude IS NOT NULL AND rp.longitude IS NOT NULL
         AND rm.indicative_rate>0 AND rp.moq_kg<=?`,
      [request.material_id,request.quality_grade,profile.id,eligibleQuantity]
    );
    const matchRadius = Number(process.env.RECYCLER_MATCH_RADIUS_KM || 50);
    const nearby = alternatives
      .map(recycler => ({
        ...recycler,
        distance: cluster.latitude == null || cluster.longitude == null
          ? Number.POSITIVE_INFINITY
          : haversineKm(
            { latitude:Number(cluster.latitude),longitude:Number(cluster.longitude) },
            { latitude:Number(recycler.latitude),longitude:Number(recycler.longitude) }
          )
      }))
      .filter(recycler => recycler.distance <= matchRadius)
      .sort((a,b) => a.distance-b.distance);

    for (const alternative of nearby) {
      const [existingAlternativeOffers] = await conn.execute(
        `SELECT id,status FROM recycler_offers
         WHERE recycler_profile_id=? AND cluster_id=? AND recycler_request_id IS NULL
           AND terms LIKE 'Alternative recycler offer%'
         ORDER BY id LIMIT 1 FOR UPDATE`,
        [alternative.id,cluster.id]
      );
      if (existingAlternativeOffers[0]) {
        if (['rejected','reassigned','collector_declined'].includes(existingAlternativeOffers[0].status)) {
          await conn.execute(
            `UPDATE recycler_offers SET rate_per_kg=?,
               terms='Alternative recycler offer; collector confirmation required',
               status='pending',requested_at=CURRENT_TIMESTAMP
             WHERE id=?`,
            [alternative.indicative_rate,existingAlternativeOffers[0].id]
          );
        }
      } else {
        await conn.execute(
          `INSERT INTO recycler_offers
           (recycler_profile_id,cluster_id,rate_per_kg,terms,status)
           VALUES (?,?,?,'Alternative recycler offer; collector confirmation required','pending')`,
          [alternative.id,cluster.id,alternative.indicative_rate]
        );
      }
      await conn.execute(
        `INSERT INTO notifications (user_id,title,message,type) VALUES (?,?,?,'offer')`,
        [alternative.user_id,'Alternative cluster offer',`${eligibleQuantity} kg of compatible material is available at ₹${alternative.indicative_rate}/kg.`]
      );
    }

    const [collectors] = await conn.execute(
      `SELECT DISTINCT l.collector_id FROM cluster_members cm
       JOIN waste_lots l ON l.id=cm.lot_id WHERE cm.cluster_id=?`,
      [cluster.id]
    );
    const [newOffers] = nearby.length
      ? await conn.execute(
        `SELECT id FROM recycler_offers WHERE cluster_id=? AND terms LIKE 'Alternative recycler offer%' AND status='pending'`,
        [cluster.id]
      )
      : [[]];

    if (!nearby.length) {
      await conn.execute(
        `INSERT INTO fallback_decisions (recycler_request_id,decision,available_qty_kg,notes)
         VALUES (?,'no_alternative',?,'No verified recycler met material, grade, MOQ, rate and location requirements')`,
        [request.id,eligibleQuantity]
      );
      for (const collector of collectors) {
        await conn.execute(
          `INSERT INTO notifications (user_id,title,message,type) VALUES (?,?,?,'fallback')`,
          [collector.collector_id,'Cluster still pending','No suitable verified recycler was found. Your cluster remains pending.']
        );
      }
    } else {
      await conn.execute(
        `INSERT INTO fallback_decisions (recycler_request_id,decision,available_qty_kg,notes)
         VALUES (?,'alternative_offered',?,?)`,
        [request.id,eligibleQuantity,`Offers sent to ${newOffers.length} compatible recycler(s)`]
      );
      for (const collector of collectors) {
        await conn.execute(
          `INSERT INTO notifications (user_id,title,message,type) VALUES (?,?,?,'fallback')`,
          [collector.collector_id,'Alternative matching started','Verified recyclers are reviewing your released cluster. No transfer occurs without your confirmation.']
        );
      }
    }
    await conn.commit();
    res.json({ message:nearby.length?'Alternative offers sent; recycler acceptance and collector confirmation are required':'No suitable alternative found; cluster remains pending', alternatives:nearby.length });
  } catch (error) {
    await conn.rollback();
    if (error?.issues) return res.status(400).json({ message:error.issues[0].message });
    next(error);
  } finally { conn.release(); }
});

router.post('/pickups/:id/schedule', authenticate, authorize('recycler'), async (req,res,next) => {
  const conn = await pool.getConnection();
  try {
    const body = z.object({
      scheduledAt:z.string().datetime(),
      transportDetails:z.string().max(255).optional()
    }).parse(req.body);
    const scheduledAt = new Date(body.scheduledAt);
    if (scheduledAt.getTime() <= Date.now()) {
      return res.status(400).json({ message:'Pickup time must be in the future' });
    }
    const profile = await profileFor(req.user.sub);
    if (!profile) return res.status(404).json({ message:'Recycler profile not found' });
    await conn.beginTransaction();
    const [pickups] = await conn.execute(
      `SELECT p.*,c.status cluster_status,c.reserved_recycler_profile_id
       FROM pickups p JOIN clusters c ON c.id=p.cluster_id
       WHERE p.id=? AND p.recycler_profile_id=? FOR UPDATE`,
      [req.params.id,profile.id]
    );
    const pickup = pickups[0];
    if (!pickup) throw Object.assign(new Error('Pickup not found'), { status:404 });
    if (!['scheduled','at_location'].includes(pickup.status) || !['accepted','reserved'].includes(pickup.cluster_status) ||
        Number(pickup.reserved_recycler_profile_id) !== Number(profile.id)) {
      throw Object.assign(new Error('This pickup is no longer active for your recycler account'), { status:409 });
    }
    const [lots] = await conn.execute(
      `SELECT DISTINCT l.id lot_id,l.collector_id
       FROM cluster_members cm JOIN waste_lots l ON l.id=cm.lot_id
       JOIN clusters c ON c.id=cm.cluster_id
       WHERE cm.cluster_id=? AND l.material_id=c.material_id
         AND l.quality_grade=c.quality_grade AND l.status='reserved'
         AND c.reserved_recycler_profile_id=?
       ORDER BY l.id FOR UPDATE`,
      [pickup.cluster_id,profile.id]
    );
    if (!lots.length) throw Object.assign(new Error('No eligible collector lots remain for this pickup'), { status:409 });
    const expiresAt = new Date(scheduledAt.getTime() + 24 * 60 * 60 * 1000);
    await conn.execute(
      `UPDATE pickups SET scheduled_at=?,transport_details=?,status='scheduled' WHERE id=?`,
      [scheduledAt,body.transportDetails?.trim() || null,pickup.id]
    );
    for (const lot of lots) {
      const [handovers] = await conn.execute(
        `SELECT * FROM qr_handovers WHERE pickup_id=? AND lot_id=? FOR UPDATE`,
        [pickup.id,lot.lot_id]
      );
      const handover = handovers[0];
      if (!handover) {
        const token = generateHandoverToken();
        await conn.execute(
          `INSERT INTO qr_handovers
           (pickup_id,lot_id,collector_id,cluster_id,qr_token_hash,qr_token_encrypted,status,expires_at)
           VALUES (?,?,?,?,?,?,'active',?)`,
          [pickup.id,lot.lot_id,lot.collector_id,pickup.cluster_id,hashHandoverToken(token),encryptHandoverToken(token),expiresAt]
        );
        continue;
      }
      if (handover.status !== 'active') {
        throw Object.assign(new Error(`Handover token for lot #${lot.lot_id} is ${handover.status} and cannot be reused`), { status:409 });
      }
      if (handover.expires_at && new Date(handover.expires_at).getTime() <= Date.now()) {
        throw Object.assign(new Error(`Handover token for lot #${lot.lot_id} has expired; contact support to issue a new pickup`), { status:409 });
      }
      let token = handover.qr_token_encrypted
        ? decryptHandoverToken(handover.qr_token_encrypted)
        : handover.qr_token;
      if (!token) throw Object.assign(new Error(`Handover token for lot #${lot.lot_id} is unavailable`), { status:409 });
      const tokenHash = hashHandoverToken(token);
      if (handover.qr_token_hash && handover.qr_token_hash !== tokenHash) {
        throw Object.assign(new Error(`Handover token for lot #${lot.lot_id} failed integrity validation`), { status:500 });
      }
      await conn.execute(
        `UPDATE qr_handovers SET collector_id=?,cluster_id=?,qr_token_hash=?,qr_token_encrypted=?,
         qr_token=NULL,expires_at=? WHERE id=?`,
        [lot.collector_id,pickup.cluster_id,tokenHash,
          handover.qr_token_encrypted || encryptHandoverToken(token),expiresAt,handover.id]
      );
    }
    await conn.commit();
    res.json({ message:'Pickup scheduled and collector handover tokens are ready',pickupId:pickup.id,scheduledAt:scheduledAt.toISOString() });
  } catch (error) {
    await conn.rollback();
    if (error?.issues) return res.status(400).json({ message:error.issues[0].message });
    next(error);
  } finally { conn.release(); }
});

router.get('/pickups', authenticate, authorize('recycler'), async (req,res) => {
  const profile = await profileFor(req.user.sub);
  const [rows] = await pool.execute(
    `SELECT p.*,c.total_weight_kg,c.quality_grade,m.name material_name,
      l.id lot_id,l.collector_id,cu.name collector_name,l.estimated_weight_kg collector_estimated_weight_kg,
      l.address lot_address,l.latitude lot_latitude,l.longitude lot_longitude,
      (SELECT q.id FROM qr_handovers q WHERE q.pickup_id=p.id AND
       (q.lot_id=l.id OR (q.lot_id IS NULL AND COALESCE(legacy_count.member_count,0)=1))
       ORDER BY (q.lot_id IS NULL),q.id LIMIT 1) qr_handover_id,
      (SELECT q.status FROM qr_handovers q WHERE q.pickup_id=p.id AND
       (q.lot_id=l.id OR (q.lot_id IS NULL AND COALESCE(legacy_count.member_count,0)=1))
       ORDER BY (q.lot_id IS NULL),q.id LIMIT 1) qr_status,
      (SELECT q.expires_at FROM qr_handovers q WHERE q.pickup_id=p.id AND
       (q.lot_id=l.id OR (q.lot_id IS NULL AND COALESCE(legacy_count.member_count,0)=1))
       ORDER BY (q.lot_id IS NULL),q.id LIMIT 1) qr_expires_at,
      (SELECT wr.weight_kg FROM weight_records wr WHERE wr.pickup_id=p.id
       AND (wr.lot_id=l.id OR (wr.lot_id IS NULL AND COALESCE(legacy_count.member_count,0)=1))
       AND wr.side='collector' LIMIT 1) collector_weight_kg,
      (SELECT wr.weight_kg FROM weight_records wr WHERE wr.pickup_id=p.id
       AND (wr.lot_id=l.id OR (wr.lot_id IS NULL AND COALESCE(legacy_count.member_count,0)=1))
       AND wr.side='recycler' LIMIT 1) recycler_weight_kg,
      (SELECT wr.difference_percent FROM weight_records wr WHERE wr.pickup_id=p.id
       AND (wr.lot_id=l.id OR (wr.lot_id IS NULL AND COALESCE(legacy_count.member_count,0)=1))
       AND wr.side='recycler' LIMIT 1) difference_percent,
      (SELECT wr.review_status FROM weight_records wr WHERE wr.pickup_id=p.id
       AND (wr.lot_id=l.id OR (wr.lot_id IS NULL AND COALESCE(legacy_count.member_count,0)=1))
       AND wr.side='recycler' LIMIT 1) weight_review_status,
      t.id transaction_id,t.transaction_reference,t.accepted_quantity_kg,t.agreed_rate_per_kg,
      t.gross_amount,t.approved_deductions,t.approved_deduction_reason,t.final_payable,
      COALESCE(py.status,'Not initiated') payment_status,py.id payment_id,py.provider payment_provider,
      (SELECT ro.rate_per_kg FROM recycler_offers ro WHERE ro.cluster_id=p.cluster_id
       AND ro.recycler_profile_id=p.recycler_profile_id AND ro.status IN ('accepted','collector_confirmed')
       ORDER BY ro.id DESC LIMIT 1) offered_rate_per_kg
     FROM pickups p JOIN clusters c ON c.id=p.cluster_id
     JOIN cluster_members cm ON cm.cluster_id=c.id
     JOIN waste_lots l ON l.id=cm.lot_id
     JOIN materials m ON m.id=l.material_id
     JOIN users cu ON cu.id=l.collector_id
     LEFT JOIN (
       SELECT cluster_id,COUNT(*) member_count
       FROM cluster_members
       GROUP BY cluster_id
     ) legacy_count ON legacy_count.cluster_id=p.cluster_id
     LEFT JOIN transactions t ON t.pickup_id=p.id AND
       (t.lot_id=l.id OR (t.lot_id IS NULL AND
        COALESCE(legacy_count.member_count,0)=1))
     LEFT JOIN payments py ON py.transaction_id=t.id
     WHERE p.recycler_profile_id=? ORDER BY p.created_at DESC,l.id`,
    [profile.id]
  );
  res.json(rows.map(row => {
    if (row.status === 'cancelled' && row.qr_status === 'active') return { ...row,qr_status:'cancelled' };
    if (row.qr_status === 'active' && row.qr_expires_at &&
        new Date(row.qr_expires_at).getTime() <= Date.now()) return { ...row,qr_status:'expired' };
    return row;
  }));
});

module.exports = router;
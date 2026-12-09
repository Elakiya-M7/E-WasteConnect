const express = require('express');
const crypto = require('crypto');
const { z } = require('zod');
const pool = require('../config/db');
const upload = require('../middleware/upload');
const { authenticate, authorize } = require('../middleware/auth');
const { uploadImage } = require('../utils/cloudinary');
const {
  decryptHandoverToken,
  encryptHandoverToken,
  hashHandoverToken
} = require('../utils/handoverToken');

const router = express.Router();

async function pickupAccess(conn, pickupId, user, lotId = null) {
  const [rows] = await conn.execute(
    `SELECT p.*,rp.user_id recycler_user_id
     FROM pickups p JOIN recycler_profiles rp ON rp.id=p.recycler_profile_id
     WHERE p.id=? LIMIT 1`,
    [pickupId]
  );
  const pickup = rows[0];
  if (!pickup) return { error:{ status:404,message:'Pickup not found' } };
  if (user.role === 'recycler' && Number(pickup.recycler_user_id) !== Number(user.sub)) {
    return { error:{ status:403,message:'This pickup is assigned to another recycler' } };
  }
  let lot=null;
  if (lotId) {
    const [lots] = await conn.execute(
      `SELECT l.* FROM cluster_members cm JOIN waste_lots l ON l.id=cm.lot_id
       WHERE cm.cluster_id=? AND l.id=? LIMIT 1`,
      [pickup.cluster_id,lotId]
    );
    lot=lots[0]||null;
    if (!lot) return { error:{ status:404,message:'Lot is not part of this pickup' } };
  }
  if (user.role === 'collector') {
    const [members] = await conn.execute(
      `SELECT 1 FROM cluster_members cm JOIN waste_lots l ON l.id=cm.lot_id
       WHERE cm.cluster_id=? AND l.collector_id=? AND (? IS NULL OR l.id=?) LIMIT 1`,
      [pickup.cluster_id,user.sub,lotId,lotId]
    );
    if (!members.length) return { error:{ status:403,message:'This pickup does not include your waste lot' } };
  }
  return { pickup,lot };
}

function handoverError(message, status) {
  return Object.assign(new Error(message), { status });
}

function assertTokenHash(token, expectedHash) {
  const actual = Buffer.from(hashHandoverToken(token), 'hex');
  const expected = Buffer.from(expectedHash || '', 'hex');
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    throw handoverError('Stored QR token could not be verified', 500);
  }
}

async function loadHandoverByToken(conn, token, userId) {
  const tokenHash = hashHandoverToken(token);
  const [rows] = await conn.execute(
    `SELECT q.*,p.recycler_profile_id,p.cluster_id pickup_cluster_id,p.status pickup_status,
            p.scheduled_at,rp.user_id recycler_user_id,l.collector_id,l.id lot_id,
            l.estimated_weight_kg,m.name material_name,c.quality_grade,u.name collector_name
     FROM qr_handovers q
     JOIN pickups p ON p.id=q.pickup_id
     JOIN recycler_profiles rp ON rp.id=p.recycler_profile_id
     JOIN clusters c ON c.id=p.cluster_id
     LEFT JOIN waste_lots l ON l.id=q.lot_id
     JOIN materials m ON m.id=COALESCE(l.material_id,c.material_id)
     LEFT JOIN users u ON u.id=l.collector_id
     WHERE q.qr_token_hash=? OR q.qr_token=? LIMIT 1 FOR UPDATE`,
    [tokenHash,token]
  );
  const qr = rows[0];
  if (!qr) throw handoverError('Invalid handover token ID', 404);
  if (Number(qr.recycler_user_id) !== Number(userId)) {
    throw handoverError('You are not authorised for this pickup', 403);
  }
  if (qr.status === 'used') throw handoverError('This handover token has already been used', 409);
  if (qr.status === 'cancelled') throw handoverError('This handover token was cancelled', 410);
  if (qr.status === 'expired' || (qr.expires_at && new Date(qr.expires_at).getTime() <= Date.now())) {
    throw handoverError('This handover token has expired', 410);
  }
  if (qr.status !== 'active') throw handoverError('This handover token is unavailable', 409);
  if (!qr.lot_id || !qr.collector_id || Number(qr.cluster_id) !== Number(qr.pickup_cluster_id)) {
    throw handoverError('This handover token is not linked to an individual collector lot', 409);
  }
  if (!['scheduled','at_location'].includes(qr.pickup_status)) {
    throw handoverError('This pickup is not active for handover', 409);
  }

  if (qr.qr_token_hash) {
    assertTokenHash(token, qr.qr_token_hash);
  } else {
    await conn.execute(
      `UPDATE qr_handovers SET qr_token_hash=?,qr_token_encrypted=?,qr_token=NULL,
       collector_id=?,cluster_id=? WHERE id=? AND qr_token=?`,
      [tokenHash,encryptHandoverToken(token),qr.collector_id,qr.pickup_cluster_id,qr.id,token]
    );
  }
  return qr;
}

async function tokenForCollector(row) {
  if (row.qr_status !== 'active') return null;
  if (['cancelled','handed_over','verified'].includes(row.status)) return null;
  if (row.qr_expires_at && new Date(row.qr_expires_at).getTime() <= Date.now()) return null;
  let token = row.qr_token_encrypted
    ? decryptHandoverToken(row.qr_token_encrypted)
    : row.qr_token_legacy;
  if (!token) return null;
  const hash = hashHandoverToken(token);
  if (row.qr_token_hash) assertTokenHash(token, row.qr_token_hash);
  else {
    await pool.execute(
      `UPDATE qr_handovers SET qr_token_hash=?,qr_token_encrypted=?,qr_token=NULL,
       collector_id=?,cluster_id=? WHERE id=? AND qr_token=?`,
      [hash,encryptHandoverToken(token),row.collector_id,row.cluster_id,row.qr_handover_id,row.qr_token_legacy]
    );
  }
  return token;
}

async function assertDemoPaymentReady(conn, transaction) {
  if (transaction.status !== 'confirmed' || !transaction.price_confirmed_at || !transaction.lot_id) {
    throw Object.assign(new Error('A confirmed, lot-specific price is required before payment'), { status:409 });
  }
  const [handovers] = await conn.execute(
    `SELECT status FROM qr_handovers q
     WHERE q.pickup_id=? AND (q.lot_id=? OR
       (q.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members cm WHERE cm.cluster_id=? LIMIT 1)=1))
     ORDER BY (q.lot_id IS NULL),q.id LIMIT 1 FOR UPDATE`,
    [transaction.pickup_id,transaction.lot_id,transaction.cluster_id]
  );
  if (!handovers[0] || handovers[0].status !== 'used') {
    throw Object.assign(new Error('QR handover must be completed before payment confirmation'), { status:409 });
  }
  const [weights] = await conn.execute(
    `SELECT side,weight_kg,review_status FROM weight_records
     WHERE pickup_id=? AND lot_id=? FOR UPDATE`,
    [transaction.pickup_id,transaction.lot_id]
  );
  const collectorWeight = weights.find(weight => weight.side === 'collector');
  const recyclerWeight = weights.find(weight => weight.side === 'recycler');
  if (!collectorWeight || !recyclerWeight || Number(collectorWeight.weight_kg)<=0 ||
      Number(recyclerWeight.weight_kg)<=0 || ['pending','rejected'].includes(recyclerWeight.review_status)) {
    throw Object.assign(new Error('Completed, approved weight verification is required before payment'), { status:409 });
  }
}

async function queueNotification(conn, userId, title, message, type) {
  await conn.execute(
    `INSERT INTO notifications (user_id,title,message,type) VALUES (?,?,?,?)`,
    [userId,title,message,type]
  );
  return { userId,title,message,type };
}

function emitNotifications(io, notifications) {
  for (const notification of notifications) {
    io?.to(`user:${notification.userId}`).emit('notification', {
      title:notification.title,message:notification.message,type:notification.type
    });
  }
}

router.get('/pickups/mine', authenticate, authorize('collector'), async (req,res,next) => {
  try {
  const [rows] = await pool.execute(
    `SELECT p.*,c.total_weight_kg cluster_weight_kg,c.quality_grade,c.id cluster_id,
      m.id material_id,m.name material_name,rp.business_name,
      l.id lot_id,l.estimated_weight_kg collector_estimated_weight_kg,l.address lot_address,
      l.latitude lot_latitude,l.longitude lot_longitude,l.collector_id,
      (SELECT q.id FROM qr_handovers q WHERE q.pickup_id=p.id AND
        (q.lot_id=l.id OR (q.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members legacy_cm WHERE legacy_cm.cluster_id=p.cluster_id)=1))
       ORDER BY (q.lot_id IS NULL),q.id LIMIT 1) qr_handover_id,
      (SELECT q.qr_token FROM qr_handovers q WHERE q.pickup_id=p.id
        AND (q.lot_id=l.id OR (q.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members legacy_cm WHERE legacy_cm.cluster_id=p.cluster_id)=1))
       ORDER BY (q.lot_id IS NULL),q.id LIMIT 1) qr_token_legacy,
      (SELECT q.qr_token_hash FROM qr_handovers q WHERE q.pickup_id=p.id AND
        (q.lot_id=l.id OR (q.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members legacy_cm WHERE legacy_cm.cluster_id=p.cluster_id)=1))
       ORDER BY (q.lot_id IS NULL),q.id LIMIT 1) qr_token_hash,
      (SELECT q.qr_token_encrypted FROM qr_handovers q WHERE q.pickup_id=p.id AND
        (q.lot_id=l.id OR (q.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members legacy_cm WHERE legacy_cm.cluster_id=p.cluster_id)=1))
       ORDER BY (q.lot_id IS NULL),q.id LIMIT 1) qr_token_encrypted,
      (SELECT q.expires_at FROM qr_handovers q WHERE q.pickup_id=p.id AND
        (q.lot_id=l.id OR (q.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members legacy_cm WHERE legacy_cm.cluster_id=p.cluster_id)=1))
       ORDER BY (q.lot_id IS NULL),q.id LIMIT 1) qr_expires_at,
      (SELECT q.status FROM qr_handovers q WHERE q.pickup_id=p.id AND
        (q.lot_id=l.id OR (q.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members legacy_cm WHERE legacy_cm.cluster_id=p.cluster_id)=1))
       ORDER BY (q.lot_id IS NULL),q.id LIMIT 1) qr_status,
      (SELECT q.handover_at FROM qr_handovers q WHERE q.pickup_id=p.id AND
        (q.lot_id=l.id OR (q.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members legacy_cm WHERE legacy_cm.cluster_id=p.cluster_id)=1))
       ORDER BY (q.lot_id IS NULL),q.id LIMIT 1) handover_at,
      (SELECT wr.weight_kg FROM weight_records wr WHERE wr.pickup_id=p.id
        AND (wr.lot_id=l.id OR (wr.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members legacy_cm WHERE legacy_cm.cluster_id=p.cluster_id)=1))
        AND wr.side='collector' LIMIT 1) collector_weight_kg,
      (SELECT wr.weight_kg FROM weight_records wr WHERE wr.pickup_id=p.id
        AND (wr.lot_id=l.id OR (wr.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members legacy_cm WHERE legacy_cm.cluster_id=p.cluster_id)=1))
        AND wr.side='recycler' LIMIT 1) recycler_weight_kg,
      (SELECT wr.difference_percent FROM weight_records wr WHERE wr.pickup_id=p.id
        AND (wr.lot_id=l.id OR (wr.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members legacy_cm WHERE legacy_cm.cluster_id=p.cluster_id)=1))
        AND wr.side='recycler' LIMIT 1) difference_percent,
      (SELECT wr.review_status FROM weight_records wr WHERE wr.pickup_id=p.id
        AND (wr.lot_id=l.id OR (wr.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members legacy_cm WHERE legacy_cm.cluster_id=p.cluster_id)=1))
        AND wr.side='recycler' LIMIT 1) weight_review_status,
      t.id transaction_id,t.transaction_reference,t.accepted_quantity_kg,t.agreed_rate_per_kg,
      t.gross_amount,t.approved_deductions,t.approved_deduction_reason,t.final_payable,
      py.id payment_id,COALESCE(py.status,'Not initiated') payment_status,py.provider payment_provider
     FROM pickups p JOIN clusters c ON c.id=p.cluster_id
     JOIN cluster_members cm ON cm.cluster_id=c.id JOIN waste_lots l ON l.id=cm.lot_id
     JOIN materials m ON m.id=l.material_id JOIN recycler_profiles rp ON rp.id=p.recycler_profile_id
     LEFT JOIN (
       SELECT cluster_id,COUNT(*) member_count
       FROM cluster_members
       GROUP BY cluster_id
     ) legacy_count ON legacy_count.cluster_id=p.cluster_id
     LEFT JOIN transactions t ON t.pickup_id=p.id AND
       (t.lot_id=l.id OR (t.lot_id IS NULL AND COALESCE(legacy_count.member_count,0)=1))
     LEFT JOIN payments py ON py.transaction_id=t.id
     WHERE l.collector_id=? ORDER BY p.created_at DESC,l.id`,
    [req.user.sub]
  );
  const pickups = await Promise.all(rows.map(async row => {
    row.qr_token = await tokenForCollector(row);
    if (row.qr_status === 'active' && row.qr_expires_at && new Date(row.qr_expires_at).getTime() <= Date.now()) {
      row.qr_status = 'expired';
    }
    delete row.qr_token_legacy;
    delete row.qr_token_hash;
    delete row.qr_token_encrypted;
    delete row.qr_expires_at;
    return row;
  }));
  res.json(pickups);
  } catch (error) {
    next(error);
  }
});

async function verifyHandover(req,res,next) {
  const conn = await pool.getConnection();
  try {
    const body = z.object({
      qrToken:z.string().trim().min(20).max(128).optional(),
      tokenId:z.string().trim().min(20).max(128).optional()
    }).refine(value => Boolean(value.qrToken || value.tokenId), 'A handover token ID is required').parse(req.body);
    const qrToken = body.qrToken || body.tokenId;
    await conn.beginTransaction();
    const qr = await loadHandoverByToken(conn,qrToken,req.user.sub);
    await conn.commit();
    res.json({
      message:'Handover token verified. Confirm the collector and lot details before completing handover.',
      pickupId:qr.pickup_id,clusterId:qr.pickup_cluster_id,lotId:qr.lot_id,
      collectorName:qr.collector_name,material:qr.material_name,
      estimatedWeightKg:Number(qr.estimated_weight_kg),qualityGrade:qr.quality_grade
    });
  } catch (error) {
    await conn.rollback();
    if (error?.issues) return res.status(400).json({ message:error.issues[0].message });
    next(error);
  } finally { conn.release(); }
}

router.post('/handover/verify', authenticate, authorize('recycler'), verifyHandover);
router.post('/handover/scan', authenticate, authorize('recycler'), verifyHandover);

router.post('/handover/confirm', authenticate, authorize('recycler'), async (req,res,next) => {
  const conn = await pool.getConnection();
  const notifications = [];
  try {
    const body = z.object({
      qrToken:z.string().trim().min(20).max(128).optional(),
      tokenId:z.string().trim().min(20).max(128).optional()
    }).refine(value => Boolean(value.qrToken || value.tokenId), 'A handover token ID is required').parse(req.body);
    const qrToken = body.qrToken || body.tokenId;
    await conn.beginTransaction();
    const qr = await loadHandoverByToken(conn,qrToken,req.user.sub);
    const [used] = await conn.execute(
      `UPDATE qr_handovers SET status='used',handover_at=CURRENT_TIMESTAMP,scanned_by=? WHERE id=? AND status='active'`,
      [req.user.sub,qr.id]
    );
    if (!used.affectedRows) throw handoverError('This handover token has already been used', 409);
    const [[pending]] = await conn.execute(
      `SELECT COUNT(*) pending_count FROM qr_handovers WHERE pickup_id=? AND lot_id IS NOT NULL AND status<>'used'`,
      [qr.pickup_id]
    );
    const handoverComplete = Number(pending.pending_count) === 0;
    if (handoverComplete) {
      await conn.execute(`UPDATE pickups SET status='handed_over' WHERE id=? AND status IN ('scheduled','at_location')`, [qr.pickup_id]);
    }
    notifications.push(await queueNotification(
      conn,qr.collector_id,'QR handover completed',
      'Recycler confirmed the pickup handover. Weight verification can continue.','handover'
    ));
    notifications.push(await queueNotification(
      conn,qr.recycler_user_id,'QR handover completed',
      'Handover confirmed. Record the final recycler-side weight.','handover'
    ));
    await conn.commit();
    emitNotifications(req.app.get('io'),notifications);
    res.json({ message:'Handover confirmed',pickupId:qr.pickup_id,lotId:qr.lot_id,handoverComplete });
  } catch (error) {
    await conn.rollback();
    if (error?.issues) return res.status(400).json({ message:error.issues[0].message });
    next(error);
  } finally { conn.release(); }
});

router.get('/pickups/:id/weights', authenticate, async (req,res,next) => {
  const conn = await pool.getConnection();
  try {
    const access = await pickupAccess(conn,req.params.id,req.user,req.query.lotId||null);
    if (access.error) return res.status(access.error.status).json({ message:access.error.message });
    if (!['collector','recycler','admin'].includes(req.user.role)) return res.status(403).json({ message:'Insufficient permissions' });
    const [weights] = await conn.execute(
      `SELECT id,lot_id,side,weight_kg,evidence_url,recorded_by,recorded_at,
              difference_kg,difference_percent,review_status,reviewed_by,reviewed_at,review_notes
       FROM weight_records WHERE pickup_id=? AND (? IS NULL OR lot_id=? OR
         (lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members cm
          JOIN pickups p ON p.cluster_id=cm.cluster_id WHERE p.id=? LIMIT 1)=1))
       ORDER BY lot_id,recorded_at`,
      [req.params.id,req.query.lotId||null,req.query.lotId||null,req.params.id]
    );
    const recyclerRecord=weights.find(item=>item.side==='recycler' &&
      (!req.query.lotId || item.lot_id==null || Number(item.lot_id)===Number(req.query.lotId)));
    res.json({
      weights,
      differenceKg:recyclerRecord?.difference_kg==null?null:Number(recyclerRecord.difference_kg),
      differencePercent:recyclerRecord?.difference_percent==null?null:Number(recyclerRecord.difference_percent),
      discrepancyFlag:!!recyclerRecord && Number(recyclerRecord.difference_percent||0)>Number(process.env.WEIGHT_TOLERANCE_PERCENT||5),
      reviewStatus:recyclerRecord?.review_status||'not_required'
    });
  } catch (error) { next(error); }
  finally { conn.release(); }
});

async function savePickupWeight(req,res,next) {
  const conn = await pool.getConnection();
  const notifications = [];
  try {
    const expectedSide = req.user.role === 'collector' ? 'collector' : req.user.role === 'recycler' ? 'recycler' : null;
    if (!expectedSide) throw Object.assign(new Error('Collector or recycler role required'), { status:403 });
    const body = z.object({
      side:z.enum(['collector','recycler']),
      weightKg:z.coerce.number().positive().refine(value=>Number(value.toFixed(2))===value,'Weight supports up to 2 decimal places'),
      evidenceUrl:z.string().optional()
    }).parse(req.body);
    if (body.side !== expectedSide) throw Object.assign(new Error('You can only record your own side of the weight verification'), { status:403 });
    await conn.beginTransaction();
    const lotId=req.params.lotId||null;
    const access = await pickupAccess(conn,req.params.id,req.user,lotId);
    if (access.error) throw Object.assign(new Error(access.error.message), { status:access.error.status });
    if (lotId) {
      const [handovers]=await conn.execute(
        `SELECT status FROM qr_handovers WHERE pickup_id=? AND lot_id=? LIMIT 1 FOR UPDATE`,
        [req.params.id,lotId]
      );
      if (handovers[0] && handovers[0].status!=='used') {
        throw Object.assign(new Error('This lot must complete QR handover before recording weight'), { status:409 });
      }
      if (!handovers[0]) {
        const [legacy]=await conn.execute(
          `SELECT status FROM qr_handovers WHERE pickup_id=? AND lot_id IS NULL AND status='used' LIMIT 1`,
          [req.params.id]
        );
        if (!legacy.length || access.pickup.status!=='handed_over') {
          throw Object.assign(new Error('QR handover must be completed before recording weight'), { status:409 });
        }
      }
    } else if (!['handed_over','verified'].includes(access.pickup.status)) {
      throw Object.assign(new Error('Weights can only be recorded after QR handover'), { status:409 });
    }
    const image = req.file ? await uploadImage(req.file,'ewaylink/weight-evidence') : null;
    const [existing] = await conn.execute(
      'SELECT id FROM weight_records WHERE pickup_id=? AND lot_id <=> ? AND side=? FOR UPDATE',
      [req.params.id,lotId,body.side]
    );
    if (existing[0]) throw Object.assign(new Error('This original weight record is already saved and cannot be overwritten'), { status:409 });
    await conn.execute(
      `INSERT INTO weight_records
       (pickup_id,lot_id,side,weight_kg,evidence_url,evidence_public_id,recorded_by)
       VALUES (?,?,?,?,?,?,?)`,
      [req.params.id,lotId,body.side,body.weightKg,image?.url||body.evidenceUrl||null,image?.publicId||null,req.user.sub]
    );

    const [weights] = await conn.execute(
      `SELECT id,side,weight_kg FROM weight_records
       WHERE pickup_id=? AND lot_id <=> ? FOR UPDATE`,
      [req.params.id,lotId]
    );
    const collectorWeight = weights.find(item => item.side === 'collector');
    const recyclerWeight = weights.find(item => item.side === 'recycler');
    let differencePercent = null;
    if (collectorWeight && recyclerWeight) {
      const difference = Math.abs(Number(recyclerWeight.weight_kg)-Number(collectorWeight.weight_kg));
      differencePercent = Number(collectorWeight.weight_kg) ? difference/Number(collectorWeight.weight_kg)*100 : 0;
      const flagged = differencePercent > Number(process.env.WEIGHT_TOLERANCE_PERCENT || 5);
      await conn.execute(
        `UPDATE weight_records SET difference_kg=?,difference_percent=?,review_status=?
         WHERE id=? AND side='recycler'`,
        [difference, differencePercent, flagged?'pending':'not_required',
          weights.find(item=>item.side==='recycler').id]
      );
      const [[pickupDiscrepancy]]=await conn.execute(
        `SELECT MAX(difference_percent) max_difference,
                MAX(review_status IN ('pending','rejected')) needs_review
         FROM weight_records WHERE pickup_id=? AND side='recycler'`,
        [req.params.id]
      );
      await conn.execute(
        'UPDATE pickups SET discrepancy_percent=?,discrepancy_flag=? WHERE id=?',
        [pickupDiscrepancy.max_difference,pickupDiscrepancy.needs_review,req.params.id]
      );
      if (flagged) {
        const collectors=access.lot?[{collector_id:access.lot.collector_id}]:(
          await conn.execute(
            `SELECT DISTINCT l.collector_id FROM cluster_members cm JOIN waste_lots l ON l.id=cm.lot_id
             WHERE cm.cluster_id=?`,
            [access.pickup.cluster_id]
          )
        )[0];
        const [recyclers] = await conn.execute('SELECT user_id FROM recycler_profiles WHERE id=?', [access.pickup.recycler_profile_id]);
        const recipients = [...collectors.map(row => row.collector_id),...recyclers.map(row => row.user_id)];
        for (const userId of new Set(recipients)) {
          notifications.push(await queueNotification(
            conn,userId,'Weight discrepancy detected',
            `The collector and recycler measurements differ by ${differencePercent.toFixed(1)}%, above the configured tolerance.`,
            'weight'
          ));
        }
      }
    }
    await conn.commit();
    emitNotifications(req.app.get('io'),notifications);
    res.status(201).json({
      message:'Original weight recorded',lotId:lotId?Number(lotId):null,
      differencePercent,
      discrepancyFlag:differencePercent !== null && differencePercent > Number(process.env.WEIGHT_TOLERANCE_PERCENT || 5),
      reviewStatus:differencePercent!==null && differencePercent>Number(process.env.WEIGHT_TOLERANCE_PERCENT||5)?'pending':'not_required'
    });
  } catch (error) {
    await conn.rollback();
    if (error?.issues) return res.status(400).json({ message:error.issues[0].message });
    next(error);
  } finally { conn.release(); }
}

router.post('/pickups/:id/weights', authenticate, upload.single('evidence'), savePickupWeight);
router.post('/pickups/:id/lots/:lotId/weights', authenticate, upload.single('evidence'), savePickupWeight);

async function confirmLotPrice(req,res,next) {
  const conn = await pool.getConnection();
  const notifications=[];
  try {
    const body = z.object({
      acceptedQuantityKg:z.coerce.number().positive().refine(value=>Number(value.toFixed(2))===value,'Accepted weight supports up to 2 decimal places'),
      agreedRatePerKg:z.coerce.number().positive().refine(value=>Number(value.toFixed(2))===value,'Rate supports up to 2 decimal places'),
      deductions:z.coerce.number().min(0).refine(value=>Number(value.toFixed(2))===value,'Deductions support up to 2 decimal places').default(0),
      deductionReason:z.string().max(500).optional(),
      changeReason:z.string().max(500).optional(),
      lotId:z.coerce.number().int().positive().optional()
    }).parse(req.body);
    await conn.beginTransaction();
    let lotId=req.params.lotId||body.lotId||null;
    if (!lotId) {
      const [members]=await conn.execute(
        `SELECT cm.lot_id FROM cluster_members cm JOIN pickups p ON p.cluster_id=cm.cluster_id
         WHERE p.id=? ORDER BY cm.lot_id LIMIT 2`,
        [req.params.id]
      );
      if (members.length!==1) {
        throw Object.assign(new Error('Specify the collector lot for this pickup'), { status:409 });
      }
      lotId=members[0].lot_id;
    }
    const access = await pickupAccess(conn,req.params.id,req.user,lotId);
    if (access.error) throw Object.assign(new Error(access.error.message), { status:access.error.status });
    const [handover]=await conn.execute(
      `SELECT status FROM qr_handovers WHERE pickup_id=? AND lot_id=? LIMIT 1 FOR UPDATE`,
      [req.params.id,lotId]
    );
    if (handover[0] && handover[0].status!=='used') {
      throw Object.assign(new Error('This lot must complete QR handover before price confirmation'), { status:409 });
    }
    if (!handover[0] && !['handed_over','verified'].includes(access.pickup.status)) {
      throw Object.assign(new Error('QR handover must be completed before transaction confirmation'), { status:409 });
    }
    const [weights] = await conn.execute(
      `SELECT id,side,weight_kg,review_status,difference_kg,difference_percent
       FROM weight_records WHERE pickup_id=? AND lot_id <=> ? FOR UPDATE`,
      [req.params.id,lotId]
    );
    const collector = weights.find(item => item.side === 'collector');
    const recycler = weights.find(item => item.side === 'recycler');
    if (!collector || !recycler) throw Object.assign(new Error('Both original weight records are required before confirmation'), { status:409 });
    if (recycler.review_status==='pending') {
      throw Object.assign(new Error('A weight discrepancy is awaiting administrator review'), { status:409 });
    }
    if (recycler.review_status==='rejected') {
      throw Object.assign(new Error('The recycler weight discrepancy was rejected; this lot cannot be priced'), { status:409 });
    }
    const maximumAccepted = Math.min(Number(collector.weight_kg),Number(recycler.weight_kg));
    if (body.acceptedQuantityKg > maximumAccepted) {
      throw Object.assign(new Error(`Accepted quantity cannot exceed the lower verified weight (${maximumAccepted} kg)`), { status:400 });
    }
    const [offers] = await conn.execute(
      `SELECT rate_per_kg FROM recycler_offers
       WHERE cluster_id=? AND recycler_profile_id=? AND status IN ('accepted','collector_confirmed') LIMIT 1`,
      [access.pickup.cluster_id,access.pickup.recycler_profile_id]
    );
    if (!offers[0] || Number(body.agreedRatePerKg.toFixed(2)) !== Number(offers[0].rate_per_kg)) {
      throw Object.assign(new Error('The confirmed rate must match the accepted recycler offer'), { status:409 });
    }
    const gross = Number((body.acceptedQuantityKg*body.agreedRatePerKg).toFixed(2));
    if (body.deductions > gross) throw Object.assign(new Error('Deductions cannot exceed the gross amount'), { status:400 });
    const finalPayable = Number((gross-body.deductions).toFixed(2));
    const deductionReason=body.deductions>0?body.deductionReason?.trim():null;
    if (body.deductions>0 && !deductionReason) {
      throw Object.assign(new Error('Provide a reason for approved deductions'), { status:400 });
    }
    const [legacyTransactions]=await conn.execute(
      `SELECT id FROM transactions WHERE pickup_id=? AND lot_id IS NULL LIMIT 1 FOR UPDATE`,
      [req.params.id]
    );
    if (legacyTransactions.length) {
      throw Object.assign(new Error('This pickup already has a legacy cluster-level transaction'), { status:409 });
    }
    const [existingRows]=await conn.execute(
      `SELECT * FROM transactions WHERE pickup_id=? AND lot_id=? FOR UPDATE`,
      [req.params.id,lotId]
    );
    let transaction=existingRows[0];
    let createdNew=false;
    let version=1;
    let changed=true;
    let paymentStatus='Not initiated';
    if (transaction) {
      if (!['confirmed','pending'].includes(transaction.status)) {
        throw Object.assign(new Error('This transaction cannot be repriced in its current state'), { status:409 });
      }
      const [payments]=await conn.execute(
        'SELECT id,status FROM payments WHERE transaction_id=? FOR UPDATE',
        [transaction.id]
      );
      if (payments[0]) paymentStatus=payments[0].status;
      const samePrice=Number(transaction.accepted_quantity_kg)===body.acceptedQuantityKg &&
        Number(transaction.agreed_rate_per_kg)===body.agreedRatePerKg &&
        Number(transaction.approved_deductions||0)===body.deductions &&
        Number(transaction.gross_amount)===gross && Number(transaction.final_payable)===finalPayable &&
        (transaction.approved_deduction_reason||null)===deductionReason;
      if (samePrice) {
        changed=false;
      } else {
        if (payments.length) {
          throw Object.assign(new Error('Price is locked after payment initiation'), { status:409 });
        }
        if (!body.changeReason?.trim()) {
          throw Object.assign(new Error('Provide a reason when changing a confirmed price'), { status:400 });
        }
        const [[latest]]=await conn.execute(
          'SELECT COALESCE(MAX(version),0) version FROM transaction_price_history WHERE transaction_id=?',
          [transaction.id]
        );
        version=Number(latest.version)+1;
        await conn.execute(
          `UPDATE transactions SET accepted_quantity_kg=?,agreed_rate_per_kg=?,gross_amount=?,
             approved_deductions=?,approved_deduction_reason=?,final_payable=?,status='confirmed',
             price_confirmed_by=?,price_confirmed_at=CURRENT_TIMESTAMP WHERE id=?`,
          [body.acceptedQuantityKg,body.agreedRatePerKg,gross,body.deductions,deductionReason,
            finalPayable,req.user.sub,transaction.id]
        );
      }
    } else {
      const transactionReference=`EWL-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
      const [created]=await conn.execute(
        `INSERT INTO transactions
         (transaction_reference,pickup_id,lot_id,accepted_quantity_kg,agreed_rate_per_kg,
          gross_amount,approved_deductions,approved_deduction_reason,final_payable,status,
          price_confirmed_by,price_confirmed_at)
         VALUES (?,?,?,?,?,?,?,?,?,'confirmed',?,CURRENT_TIMESTAMP)`,
        [transactionReference,req.params.id,lotId,body.acceptedQuantityKg,body.agreedRatePerKg,
          gross,body.deductions,deductionReason,finalPayable,req.user.sub]
      );
      transaction={id:created.insertId,transaction_reference:transactionReference};
      createdNew=true;
    }
    if (changed) {
      await conn.execute(
        `INSERT INTO transaction_price_history
         (transaction_id,version,accepted_quantity_kg,agreed_rate_per_kg,gross_amount,
          approved_deductions,approved_deduction_reason,final_payable,change_reason,confirmed_by)
         VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [transaction.id,version,body.acceptedQuantityKg,body.agreedRatePerKg,gross,
          body.deductions,deductionReason,finalPayable,body.changeReason?.trim()||null,req.user.sub]
      );
    }
    const [[priceVersion]]=await conn.execute(
      'SELECT COALESCE(MAX(version),0) version FROM transaction_price_history WHERE transaction_id=?',
      [transaction.id]
    );
    version=Number(priceVersion.version)||1;
    const [[lotCount]]=await conn.execute(
      'SELECT COUNT(DISTINCT lot_id) lot_count FROM qr_handovers WHERE pickup_id=? AND lot_id IS NOT NULL',
      [req.params.id]
    );
    const [[confirmedCount]]=await conn.execute(
      `SELECT COUNT(DISTINCT t.lot_id) confirmed_count FROM transactions t
       JOIN qr_handovers q ON q.pickup_id=t.pickup_id AND q.lot_id=t.lot_id
       WHERE t.pickup_id=? AND t.lot_id IS NOT NULL AND t.status='confirmed'`,
      [req.params.id]
    );
    if (Number(confirmedCount.confirmed_count)>=Number(lotCount.lot_count)) {
      await conn.execute(`UPDATE pickups SET status='verified' WHERE id=?`, [req.params.id]);
    }
    if (changed) {
      const [collectorRows]=await conn.execute(
        'SELECT collector_id FROM waste_lots WHERE id=?',
        [lotId]
      );
      const [recyclerRows]=await conn.execute(
        'SELECT user_id FROM recycler_profiles WHERE id=?',
        [access.pickup.recycler_profile_id]
      );
      for (const recipient of new Set([collectorRows[0]?.collector_id,recyclerRows[0]?.user_id].filter(Boolean))) {
        notifications.push(await queueNotification(
          conn,recipient,'Lot price confirmed',
          `Transaction ${transaction.transaction_reference} has a confirmed price of ₹${finalPayable}.`,
          'transaction'
        ));
      }
    }
    await conn.commit();
    emitNotifications(req.app.get('io'),notifications);
    res.status(createdNew?201:200).json({
      transactionId:transaction.id,
      transactionReference:transaction.transaction_reference,
      version,
      idempotent:!changed,
      acceptedQuantityKg:body.acceptedQuantityKg,
      agreedRatePerKg:body.agreedRatePerKg,
      grossAmount:gross,
      approvedDeductions:body.deductions,
      finalPayable,
      status:'confirmed',
      paymentStatus
    });
  } catch (error) {
    await conn.rollback();
    if (error?.issues) return res.status(400).json({ message:error.issues[0].message });
    next(error);
  } finally { conn.release(); }
}

router.post('/pickups/:id/confirm', authenticate, authorize('recycler'), confirmLotPrice);
router.post('/pickups/:id/lots/:lotId/confirm', authenticate, authorize('recycler'), confirmLotPrice);

router.get('/transactions/mine', authenticate, authorize('collector','recycler','admin'), async (req,res,next) => {
  try {
    const filter=z.object({
      from:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      to:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      materialId:z.coerce.number().int().positive().optional(),
      paymentStatus:z.string().max(30).optional(),
      clusterId:z.coerce.number().int().positive().optional(),
      reference:z.string().max(40).optional()
    }).parse(req.query);
    const conditions=[];
    const params=[];
    if (req.user.role==='collector') {
      conditions.push('l.collector_id=?');
      params.push(req.user.sub);
    } else if (req.user.role==='recycler') {
      conditions.push('rp.user_id=?');
      params.push(req.user.sub);
    }
    if (filter.from) { conditions.push('DATE(COALESCE(t.created_at,p.created_at))>=?'); params.push(filter.from); }
    if (filter.to) { conditions.push('DATE(COALESCE(t.created_at,p.created_at))<=?'); params.push(filter.to); }
    if (filter.materialId) { conditions.push('l.material_id=?'); params.push(filter.materialId); }
    if (filter.paymentStatus) { conditions.push(`COALESCE(py.status,'Not initiated')=?`); params.push(filter.paymentStatus); }
    if (filter.clusterId) { conditions.push('c.id=?'); params.push(filter.clusterId); }
    if (filter.reference) { conditions.push('t.transaction_reference LIKE ?'); params.push(`%${filter.reference}%`); }
    const [rows]=await pool.execute(
      `SELECT p.id pickup_id,p.status pickup_status,p.created_at pickup_created_at,
              c.id cluster_id,c.quality_grade,m.id material_id,m.name material_name,
              COALESCE(t.lot_id,l.id) lot_id,l.estimated_weight_kg collector_estimated_weight_kg,
              l.collector_id,cu.name collector_name,rp.id recycler_profile_id,rp.business_name recycler_business_name,
              t.id transaction_id,t.transaction_reference,t.status transaction_status,t.created_at transaction_created_at,
              t.accepted_quantity_kg,t.agreed_rate_per_kg,t.gross_amount,t.approved_deductions,
              t.approved_deduction_reason,t.final_payable,t.price_confirmed_by,t.price_confirmed_at,
              COALESCE(py.status,'Not initiated') payment_status,py.id payment_id,py.provider payment_provider,
              py.payment_method,py.provider_reference,py.paid_at,py.demo_confirmed_at,
              (SELECT wr.weight_kg FROM weight_records wr WHERE wr.pickup_id=p.id
                AND (wr.lot_id=l.id OR (wr.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members legacy_cm WHERE legacy_cm.cluster_id=p.cluster_id)=1))
                AND wr.side='collector' LIMIT 1) collector_weight_kg,
              (SELECT wr.weight_kg FROM weight_records wr WHERE wr.pickup_id=p.id
                AND (wr.lot_id=l.id OR (wr.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members legacy_cm WHERE legacy_cm.cluster_id=p.cluster_id)=1))
                AND wr.side='recycler' LIMIT 1) recycler_weight_kg,
              (SELECT wr.difference_percent FROM weight_records wr WHERE wr.pickup_id=p.id
                AND (wr.lot_id=l.id OR (wr.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members legacy_cm WHERE legacy_cm.cluster_id=p.cluster_id)=1))
                AND wr.side='recycler' LIMIT 1) difference_percent,
              (SELECT wr.review_status FROM weight_records wr WHERE wr.pickup_id=p.id
                AND (wr.lot_id=l.id OR (wr.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members legacy_cm WHERE legacy_cm.cluster_id=p.cluster_id)=1))
                AND wr.side='recycler' LIMIT 1) weight_review_status,
              (SELECT q.id FROM qr_handovers q WHERE q.pickup_id=p.id AND
                (q.lot_id=l.id OR (q.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members legacy_cm WHERE legacy_cm.cluster_id=p.cluster_id)=1))
               ORDER BY (q.lot_id IS NULL),q.id LIMIT 1) qr_handover_id,
              (SELECT q.status FROM qr_handovers q WHERE q.pickup_id=p.id AND
                (q.lot_id=l.id OR (q.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members legacy_cm WHERE legacy_cm.cluster_id=p.cluster_id)=1))
               ORDER BY (q.lot_id IS NULL),q.id LIMIT 1) qr_status,
              (SELECT q.handover_at FROM qr_handovers q WHERE q.pickup_id=p.id AND
                (q.lot_id=l.id OR (q.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members legacy_cm WHERE legacy_cm.cluster_id=p.cluster_id)=1))
               ORDER BY (q.lot_id IS NULL),q.id LIMIT 1) handover_at
       FROM pickups p JOIN clusters c ON c.id=p.cluster_id
       JOIN cluster_members cm ON cm.cluster_id=c.id JOIN waste_lots l ON l.id=cm.lot_id
       JOIN materials m ON m.id=l.material_id JOIN recycler_profiles rp ON rp.id=p.recycler_profile_id
       JOIN users cu ON cu.id=l.collector_id
       LEFT JOIN (
         SELECT cluster_id,COUNT(*) member_count
         FROM cluster_members
         GROUP BY cluster_id
       ) legacy_count ON legacy_count.cluster_id=p.cluster_id
       LEFT JOIN transactions t ON t.pickup_id=p.id AND
         (t.lot_id=l.id OR (t.lot_id IS NULL AND COALESCE(legacy_count.member_count,0)=1))
       LEFT JOIN payments py ON py.transaction_id=t.id
       WHERE ${conditions.length?conditions.join(' AND '):'1=1'}
       ORDER BY COALESCE(t.created_at,p.created_at) DESC,p.id DESC,l.id`,
      params
    );
    res.json(rows);
  } catch (error) {
    if (error?.issues) return res.status(400).json({ message:error.issues[0].message });
    next(error);
  }
});

router.post('/transactions/:id/payment', authenticate, authorize('recycler'), async (req,res,next) => {
  const conn=await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows]=await conn.execute(
      `SELECT t.*,p.recycler_profile_id,rp.user_id recycler_user_id
       FROM transactions t JOIN pickups p ON p.id=t.pickup_id
       JOIN recycler_profiles rp ON rp.id=p.recycler_profile_id
       WHERE t.id=? FOR UPDATE`,
      [req.params.id]
    );
    const transaction=rows[0];
    if (!transaction) throw Object.assign(new Error('Transaction not found'), { status:404 });
    if (Number(transaction.recycler_user_id)!==Number(req.user.sub)) {
      throw Object.assign(new Error('You cannot initiate payment for this transaction'), { status:403 });
    }
    if (transaction.status!=='confirmed') {
      throw Object.assign(new Error('A confirmed price is required before payment initiation'), { status:409 });
    }
    const [existing]=await conn.execute(
      'SELECT * FROM payments WHERE transaction_id=? FOR UPDATE',
      [transaction.id]
    );
    if (existing[0]) {
      await conn.commit();
      return res.json({ paymentId:existing[0].id,status:existing[0].status,provider:existing[0].provider,idempotent:true });
    }
    const [created]=await conn.execute(
      `INSERT INTO payments (transaction_id,amount,status,provider,payment_method)
       VALUES (?,?,'Pending','simulated','demo')`,
      [transaction.id,transaction.final_payable]
    );
    await conn.execute(
      `INSERT INTO payment_events (payment_id,status,note,recorded_by)
       VALUES (?,'Pending','Demo payment initiated; no bank transfer was made',?)`,
      [created.insertId,req.user.sub]
    );
    await conn.commit();
    res.status(201).json({ paymentId:created.insertId,status:'Pending',provider:'simulated',idempotent:false });
  } catch (error) {
    await conn.rollback();
    next(error);
  } finally { conn.release(); }
});

router.post('/transactions/:id/demo-payment/confirm', authenticate, authorize('recycler'), async (req,res,next) => {
  const conn = await pool.getConnection();
  const notifications = [];
  try {
    await conn.beginTransaction();
    const [transactions] = await conn.execute(
      `SELECT t.*,p.status pickup_status,p.cluster_id,rp.user_id recycler_user_id,l.collector_id
       FROM transactions t
       JOIN pickups p ON p.id=t.pickup_id
       JOIN recycler_profiles rp ON rp.id=p.recycler_profile_id
       LEFT JOIN waste_lots l ON l.id=t.lot_id
       WHERE t.id=? FOR UPDATE`,
      [req.params.id]
    );
    const transaction = transactions[0];
    if (!transaction) throw Object.assign(new Error('Transaction not found'), { status:404 });
    if (Number(transaction.recycler_user_id) !== Number(req.user.sub)) {
      throw Object.assign(new Error('You cannot confirm payment for this transaction'), { status:403 });
    }
    await assertDemoPaymentReady(conn,transaction);

    const [existingRows] = await conn.execute(
      `SELECT * FROM payments WHERE transaction_id=? FOR UPDATE`,
      [transaction.id]
    );
    let payment = existingRows[0];
    if (payment && payment.provider !== 'simulated') {
      throw Object.assign(new Error('This payment must be completed by its configured provider'), { status:409 });
    }
    if (payment && Number(payment.amount) !== Number(transaction.final_payable)) {
      throw Object.assign(new Error('Payment amount does not match the confirmed transaction amount'), { status:409 });
    }
    if (payment && ['Demo Paid','Demo Confirmed','Paid'].includes(payment.status)) {
      await conn.commit();
      return res.json({
        paymentId:payment.id,status:payment.status,transactionReference:transaction.transaction_reference,
        provider:payment.provider,idempotent:true
      });
    }
    if (payment && !['Pending','Processing'].includes(payment.status)) {
      throw Object.assign(new Error(`A ${payment.status} payment cannot be confirmed as demo-paid`), { status:409 });
    }
    const confirmationNote = 'Recycler confirmed demo payment. No real money was transferred.';
    if (!payment) {
      const [created] = await conn.execute(
        `INSERT INTO payments
         (transaction_id,amount,status,provider,payment_method)
         VALUES (?,?,'Pending','simulated','demo')`,
        [transaction.id,transaction.final_payable]
      );
      payment = { id:created.insertId };
      await conn.execute(
        `INSERT INTO payment_events (payment_id,status,note,recorded_by)
         VALUES (?,'Pending','Demo payment created for explicit recycler confirmation',?)`,
        [payment.id,req.user.sub]
      );
    }
    await conn.execute(
      `UPDATE payments SET status='Demo Paid',payment_method='demo',demo_confirmed_by=?,
       demo_confirmed_at=CURRENT_TIMESTAMP,confirmation_note=?,provider_reference=NULL,paid_at=NULL
       WHERE id=? AND status IN ('Pending','Processing')`,
      [req.user.sub,confirmationNote,payment.id]
    );
    await conn.execute(
      `INSERT INTO payment_events (payment_id,status,note,recorded_by)
       VALUES (?,'Demo Paid',?,?)`,
      [payment.id,confirmationNote,req.user.sub]
    );
    notifications.push(await queueNotification(
      conn,transaction.collector_id,'Demo payment confirmed',
      'The recycler confirmed the demo payment. No real money was transferred.','payment'
    ));
    notifications.push(await queueNotification(
      conn,req.user.sub,'Demo payment confirmed',
      `Payment ${transaction.transaction_reference} is recorded as Demo Paid. No real money was transferred.`,'payment'
    ));
    await conn.commit();
    emitNotifications(req.app.get('io'),notifications);
    res.json({
      paymentId:payment.id,status:'Demo Paid',transactionReference:transaction.transaction_reference,
      provider:'simulated',idempotent:false
    });
  } catch (error) {
    await conn.rollback();
    next(error);
  } finally { conn.release(); }
});

router.get('/payments/mine', authenticate, authorize('collector','recycler','admin'), async (req,res) => {
  let query = '';
  let params = [];
  if (req.user.role === 'collector') {
    query = `SELECT py.*,t.accepted_quantity_kg,t.agreed_rate_per_kg,t.gross_amount,t.approved_deductions,t.final_payable,
      p.id pickup_id,c.id cluster_id
      FROM payments py JOIN transactions t ON t.id=py.transaction_id JOIN pickups p ON p.id=t.pickup_id
      JOIN clusters c ON c.id=p.cluster_id JOIN cluster_members cm ON cm.cluster_id=c.id
      JOIN waste_lots l ON l.id=cm.lot_id
      WHERE l.collector_id=? AND (t.lot_id=l.id OR
        (t.lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members legacy_cm WHERE legacy_cm.cluster_id=c.id)=1))
      ORDER BY py.created_at DESC`;
    params = [req.user.sub];
  } else if (req.user.role === 'recycler') {
    query = `SELECT py.*,t.accepted_quantity_kg,t.agreed_rate_per_kg,t.gross_amount,t.approved_deductions,t.final_payable,p.id pickup_id
      FROM payments py JOIN transactions t ON t.id=py.transaction_id JOIN pickups p ON p.id=t.pickup_id
      JOIN recycler_profiles rp ON rp.id=p.recycler_profile_id WHERE rp.user_id=? ORDER BY py.created_at DESC`;
    params = [req.user.sub];
  } else {
    query = `SELECT py.*,t.accepted_quantity_kg,t.agreed_rate_per_kg,t.gross_amount,t.approved_deductions,t.final_payable,p.id pickup_id
      FROM payments py JOIN transactions t ON t.id=py.transaction_id JOIN pickups p ON p.id=t.pickup_id
      ORDER BY py.created_at DESC`;
  }
  const [rows] = await pool.execute(query,params);
  res.json(rows);
});

router.get('/transactions/:id/receipt', authenticate, async (req,res,next) => {
  const conn = await pool.getConnection();
  try {
    const [rows] = await conn.execute(
      `SELECT t.*,py.id payment_id,py.status payment_status,py.provider,py.payment_method,
        py.provider_reference,py.paid_at,py.demo_confirmed_at,py.confirmation_note,
        py.created_at payment_created_at,
        p.id pickup_id,p.cluster_id,p.scheduled_at,p.created_at pickup_created_at,p.recycler_profile_id,
        c.quality_grade,m.id material_id,m.name material_name,
        l.id lot_id,l.collector_id,l.estimated_weight_kg collector_estimated_weight_kg,l.address collector_address,
        cu.name collector_name,cu.email collector_email,rp.user_id recycler_user_id,
        ru.name recycler_name,ru.email recycler_email,rp.business_name recycler_business_name

       FROM transactions t JOIN pickups p ON p.id=t.pickup_id
       JOIN recycler_profiles rp ON rp.id=p.recycler_profile_id
       JOIN users ru ON ru.id=rp.user_id
       JOIN clusters c ON c.id=p.cluster_id
       LEFT JOIN waste_lots l ON l.id=t.lot_id
       JOIN materials m ON m.id=COALESCE(l.material_id,c.material_id)
       LEFT JOIN users cu ON cu.id=l.collector_id
       JOIN payments py ON py.transaction_id=t.id

       WHERE t.id=? AND py.status IN ('Paid','Demo Confirmed','Demo Paid') LIMIT 1`,
      [req.params.id]
    );
    const receipt = rows[0];
    if (!receipt) return res.status(404).json({ message:'Transaction receipt not found' });
    if (!receipt.lot_id) {
      return res.status(409).json({ message:'This legacy transaction has no lot-specific receipt attribution' });
    }
    if (req.user.role === 'collector') {
      if (Number(receipt.collector_id)!==Number(req.user.sub)) return res.status(403).json({ message:'You cannot view this receipt' });
    } else if (req.user.role === 'recycler' && Number(receipt.recycler_user_id) !== Number(req.user.sub)) {
      return res.status(403).json({ message:'You cannot view this receipt' });
    } else if (!['collector','recycler','admin'].includes(req.user.role)) {
      return res.status(403).json({ message:'Insufficient permissions' });
    }
    const [weights] = await conn.execute(
      `SELECT id,side,weight_kg,difference_kg,difference_percent,review_status,evidence_url,
              recorded_by,recorded_at,reviewed_by,reviewed_at,review_notes
       FROM weight_records WHERE pickup_id=? AND lot_id=? ORDER BY recorded_at`,
      [receipt.pickup_id,receipt.lot_id]
    );
    const [handoverRows]=await conn.execute(
      `SELECT id,CONCAT('QR-',LPAD(id,12,'0')) qr_reference,status,handover_at,scanned_by,created_at FROM qr_handovers
       WHERE pickup_id=? AND (lot_id=? OR
         (lot_id IS NULL AND (SELECT COUNT(*) FROM cluster_members cm JOIN pickups p ON p.cluster_id=cm.cluster_id
          WHERE p.id=? LIMIT 1)=1))
       ORDER BY (lot_id IS NULL),id LIMIT 1`,
      [receipt.pickup_id,receipt.lot_id,receipt.pickup_id]
    );
    const [priceHistory]=await conn.execute(
      `SELECT version,accepted_quantity_kg,agreed_rate_per_kg,gross_amount,approved_deductions,
              approved_deduction_reason,final_payable,change_reason,confirmed_by,confirmed_at
       FROM transaction_price_history WHERE transaction_id=? ORDER BY version`,
      [receipt.id]
    );
    const [paymentEvents]=await conn.execute(
      `SELECT status,provider_reference,note,recorded_by,recorded_at
       FROM payment_events WHERE payment_id=? ORDER BY recorded_at,id`,
      [receipt.payment_id]
    );
    const [disputes]=await conn.execute(
      `SELECT d.id,d.description,d.status,d.created_at,d.resolution_notes,d.resolved_at
       FROM disputes d WHERE d.transaction_id=? ORDER BY d.created_at`,
      [receipt.id]
    );
    const [disputeEvidence]=await conn.execute(
      `SELECT e.id,e.dispute_id,e.file_url,e.description,e.uploaded_by,e.created_at
       FROM dispute_evidence e JOIN disputes d ON d.id=e.dispute_id
       WHERE d.transaction_id=? ORDER BY e.created_at,e.id`,
      [receipt.id]
    );
    res.json({ ...receipt,weights,handover:handoverRows[0]||null,priceHistory,paymentEvents,disputes,disputeEvidence });
  } catch (error) { next(error); }
  finally { conn.release(); }
});

router.post('/payments/:id/status', authenticate, authorize('recycler','admin'), async (req,res,next) => {
  const conn = await pool.getConnection();
  try {
    const body = z.object({
      status:z.enum(['Processing','Failed']),
      note:z.string().max(500).optional()
    }).parse(req.body);
    await conn.beginTransaction();
    const [rows] = await conn.execute(
      `SELECT py.*,rp.user_id recycler_user_id FROM payments py
       JOIN transactions t ON t.id=py.transaction_id JOIN pickups p ON p.id=t.pickup_id
       JOIN recycler_profiles rp ON rp.id=p.recycler_profile_id WHERE py.id=? FOR UPDATE`,
      [req.params.id]
    );
    const payment = rows[0];
    if (!payment) throw Object.assign(new Error('Payment not found'), { status:404 });
    if (req.user.role === 'recycler' && payment.recycler_user_id !== req.user.sub) {
      throw Object.assign(new Error('You cannot update this payment'), { status:403 });
    }
    if (payment.provider!=='simulated') {
      throw Object.assign(new Error('Payment status must be confirmed by its configured provider'), { status:409 });
    }
    if (payment.status===body.status) {
      await conn.commit();
      return res.json({ status:payment.status,idempotent:true });
    }
    const permitted=(payment.status==='Pending'&&body.status==='Processing')||
      (req.user.role==='admin'&&['Pending','Processing'].includes(payment.status)&&body.status==='Failed')||
      (req.user.role==='admin'&&payment.status==='Failed'&&body.status==='Processing');
    if (!permitted) {
      throw Object.assign(new Error(`Payment cannot move from ${payment.status} to ${body.status}`), { status:409 });
    }
    if (body.status==='Failed'&&req.user.role!=='admin') {
      throw Object.assign(new Error('Only an administrator can record a failed demo payment'), { status:403 });
    }
    await conn.execute(
      `UPDATE payments SET status=? WHERE id=?`,
      [body.status,req.params.id]
    );
    await conn.execute(
      `INSERT INTO payment_events (payment_id,status,note,recorded_by)
       VALUES (?,?,?,?)`,
      [req.params.id,body.status,body.note||`Demo payment marked ${body.status}; no transfer confirmation was received`,req.user.sub]
    );
    await conn.commit();
    res.json({ status:body.status,idempotent:false });
  } catch (error) {
    await conn.rollback();
    if (error?.issues) return res.status(400).json({ message:error.issues[0].message });
    next(error);
  } finally { conn.release(); }
});

router.post('/payments/:id/demo-confirm', authenticate, authorize('admin'), async (req,res,next) => {
  const conn=await pool.getConnection();
  try {
    const body=z.object({note:z.string().trim().min(10).max(500)}).parse(req.body);
    await conn.beginTransaction();
    const [rows]=await conn.execute(
      `SELECT py.*,t.lot_id,t.pickup_id,p.cluster_id,t.status transaction_status,t.price_confirmed_at,
              p.recycler_profile_id,rp.user_id recycler_user_id
       FROM payments py JOIN transactions t ON t.id=py.transaction_id
       JOIN pickups p ON p.id=t.pickup_id JOIN recycler_profiles rp ON rp.id=p.recycler_profile_id
       WHERE py.id=? FOR UPDATE`,
      [req.params.id]
    );
    const payment=rows[0];
    if (!payment) throw Object.assign(new Error('Payment not found'),{status:404});
    if (payment.provider!=='simulated') {
      throw Object.assign(new Error('Only explicitly simulated payments can use demo confirmation'),{status:409});
    }
    if (['Demo Paid','Demo Confirmed'].includes(payment.status)) {
      await conn.commit();
      return res.json({status:payment.status,idempotent:true,providerReference:null});
    }
    if (!['Pending','Processing'].includes(payment.status)) {
      throw Object.assign(new Error(`A ${payment.status} payment cannot be demo-confirmed`),{status:409});
    }
    await assertDemoPaymentReady(conn,{
      status:payment.transaction_status,price_confirmed_at:payment.price_confirmed_at,
      lot_id:payment.lot_id,pickup_id:payment.pickup_id,cluster_id:payment.cluster_id
    });
    await conn.execute(
      `UPDATE payments SET status='Demo Paid',demo_confirmed_by=?,demo_confirmed_at=CURRENT_TIMESTAMP,
       confirmation_note=?,provider_reference=NULL,paid_at=NULL WHERE id=?`,
      [req.user.sub,body.note,req.params.id]
    );
    await conn.execute(
      `INSERT INTO payment_events (payment_id,status,note,recorded_by)
       VALUES (?,'Demo Paid',?,?)`,
      [req.params.id,body.note,req.user.sub]
    );
    const [collectors]=await conn.execute(
      'SELECT collector_id FROM waste_lots WHERE id=?',
      [payment.lot_id]
    );
    const notifications=[];
    if (collectors[0]) {
      notifications.push(await queueNotification(
        conn,collectors[0].collector_id,'Demo payment confirmed',
        'An administrator recorded demo payment confirmation. No bank or UPI transfer was made.',
        'payment'
      ));
    }
    await conn.commit();
    emitNotifications(req.app.get('io'),notifications);
    res.json({status:'Demo Paid',idempotent:false,providerReference:null});
  } catch(error) {
    await conn.rollback();
    if (error?.issues) return res.status(400).json({message:error.issues[0].message});
    next(error);
  } finally { conn.release(); }
});

router.post('/disputes', authenticate, authorize('collector'), upload.array('evidence',5), async (req,res,next) => {
  const conn = await pool.getConnection();
  try {
    const body = z.object({
      transactionId:z.coerce.number().int().positive(),
      description:z.string().min(10).max(2000)
    }).parse(req.body);
    await conn.beginTransaction();
    const [txs] = await conn.execute(
      `SELECT t.id,t.pickup_id,t.lot_id,p.cluster_id FROM transactions t JOIN pickups p ON p.id=t.pickup_id
       WHERE t.id=? FOR UPDATE`,
      [body.transactionId]
    );
    const transaction = txs[0];
    if (!transaction) throw Object.assign(new Error('Transaction not found'), { status:404 });
    const [activeDisputes]=await conn.execute(
      `SELECT id FROM disputes WHERE transaction_id=? AND status IN ('open','under_review') LIMIT 1 FOR UPDATE`,
      [transaction.id]
    );
    if (activeDisputes.length) {
      throw Object.assign(new Error('This transaction already has an open dispute'), { status:409 });
    }
    if (!transaction.lot_id) {
      const [[members]]=await conn.execute(
        'SELECT COUNT(*) member_count FROM cluster_members WHERE cluster_id=?',
        [transaction.cluster_id]
      );
      if (Number(members.member_count)!==1) {
        throw Object.assign(new Error('This legacy transaction has no lot-specific dispute attribution'), { status:409 });
      }
    }
    const [membership] = await conn.execute(
      `SELECT 1 FROM cluster_members cm JOIN waste_lots l ON l.id=cm.lot_id
       WHERE cm.cluster_id=? AND l.collector_id=? AND (? IS NULL OR l.id=?) LIMIT 1`,
      [transaction.cluster_id,req.user.sub,transaction.lot_id,transaction.lot_id]
    );
    if (!membership.length) throw Object.assign(new Error('You can only dispute your own transaction'), { status:403 });
    const [result] = await conn.execute(
      `INSERT INTO disputes (transaction_id,raised_by,description,status) VALUES (?,?,?,'open')`,
      [body.transactionId,req.user.sub,body.description]
    );
    for (const file of req.files || []) {
      const image = await uploadImage(file,'ewaylink/dispute-evidence');
      await conn.execute(
        `INSERT INTO dispute_evidence (dispute_id,file_url,public_id,uploaded_by) VALUES (?,?,?,?)`,
        [result.insertId,image.url,image.publicId,req.user.sub]
      );
    }
    await conn.execute(`UPDATE transactions SET status='disputed' WHERE id=?`, [body.transactionId]);
    const [admins] = await conn.execute(`SELECT id FROM users WHERE role='admin' AND status='active'`);
    const notifications = [];
    for (const admin of admins) {
      notifications.push(await queueNotification(conn,admin.id,'New transaction dispute',`Dispute #${result.insertId} requires review.`,'dispute'));
    }
    await conn.commit();
    emitNotifications(req.app.get('io'),notifications);
    res.status(201).json({ id:result.insertId,message:'Dispute submitted for review' });
  } catch (error) {
    await conn.rollback();
    if (error?.issues) return res.status(400).json({ message:error.issues[0].message });
    next(error);
  } finally { conn.release(); }
});

router.get('/disputes/mine', authenticate, authorize('collector'), async (req,res) => {
  const [rows] = await pool.execute(
    `SELECT d.*,t.id transaction_id,t.final_payable
     FROM disputes d JOIN transactions t ON t.id=d.transaction_id
     WHERE d.raised_by=? ORDER BY d.created_at DESC`,
    [req.user.sub]
  );
  res.json(rows);
});

module.exports = router;

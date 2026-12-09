const cron = require('node-cron');
const pool = require('../config/db');
const { eligibleClusterQuantitySql } = require('../utils/clusterQuantity');

async function runFallbackCheck(io) {
  const conn = await pool.getConnection();
  const liveNotifications = [];
  try {
    await conn.beginTransaction();
    const [expired] = await conn.execute(
      `SELECT rr.*,rp.user_id recycler_user_id,c.status cluster_status,
              c.reserved_recycler_profile_id,
              CASE WHEN c.id IS NULL OR c.material_id<>rr.material_id OR c.quality_grade<>rr.quality_grade
                   THEN 0 ELSE 1 END cluster_matches_request
       FROM recycler_requests rr
       JOIN recycler_profiles rp ON rp.id=rr.recycler_profile_id
       LEFT JOIN clusters c ON c.id=rr.cluster_id
       WHERE rr.fallback_status='waiting' AND rr.deadline_at IS NOT NULL AND rr.deadline_at<=NOW()
         AND (c.id IS NULL OR (
           c.status NOT IN ('accepted','completed','cancelled')
           AND (c.status<>'reserved' OR c.reserved_recycler_profile_id=rr.recycler_profile_id)
         ))
       FOR UPDATE`
    );

    for (const request of expired) {
      let eligibleQuantity = 0;
      if (request.cluster_id) {
        const [quantityRows] = await conn.execute(
          `SELECT ${eligibleClusterQuantitySql('c', 'rr', true)} eligible_quantity_kg
           FROM clusters c
           WHERE c.id = ?`,
          [request.recycler_profile_id, request.cluster_id]
        );
        eligibleQuantity = Number(quantityRows[0]?.eligible_quantity_kg || 0);
      }
      const available = request.cluster_matches_request ? eligibleQuantity : 0;
      if (available >= Number(request.requested_qty_kg) && request.cluster_id) {
        await conn.execute(
          `UPDATE recycler_requests SET fallback_status='alternative_offered',available_qty_kg=? WHERE id=? AND fallback_status='waiting'`,
          [available,request.id]
        );
        await conn.execute(
          `UPDATE clusters SET status='offered'
           WHERE id=? AND status IN ('forming','eligible','offered')`,
          [request.cluster_id]
        );
        const [rates] = await conn.execute(
          `SELECT indicative_rate FROM recycler_materials
           WHERE recycler_profile_id=? AND material_id=? AND accepted_grade=?`,
          [request.recycler_profile_id,request.material_id,request.quality_grade]
        );
        if (rates[0]) {
          await conn.execute(
            `INSERT INTO recycler_offers
               (recycler_profile_id,cluster_id,recycler_request_id,rate_per_kg,terms,status)
               VALUES (?,?,?,?, 'Requested quantity reached; recycler acceptance required','pending')
               ON DUPLICATE KEY UPDATE recycler_request_id=VALUES(recycler_request_id),
                 rate_per_kg=VALUES(rate_per_kg),terms=VALUES(terms),
               status=IF(status IN ('pending','accepted'),status,'pending'),requested_at=CURRENT_TIMESTAMP`,
              [request.recycler_profile_id,request.cluster_id,request.id,rates[0].indicative_rate]
          );
        }
        await conn.execute(
          `INSERT INTO fallback_decisions (recycler_request_id,decision,available_qty_kg,notes)
           VALUES (?,'alternative_offered',?,'Requested quantity reached before fallback')`,
          [request.id,available]
        );
        await conn.execute(
          'INSERT INTO notifications (user_id,title,message,type) VALUES (?,?,?,?)',
          [request.recycler_user_id,'Requested quantity reached',`${available} kg is now available. Review and accept the matching offer to schedule pickup.`,'offer']
        );
        liveNotifications.push({ userId:request.recycler_user_id,title:'Requested quantity reached',message:`${available} kg is now available. Review and accept the matching offer to schedule pickup.`,type:'offer' });
        continue;
      }

      const [updated] = await conn.execute(
        `UPDATE recycler_requests
         SET fallback_status='fallback_pending',available_qty_kg=?
         WHERE id=? AND fallback_status='waiting' AND deadline_at<=NOW()`,
        [available,request.id]
      );
      if (!updated.affectedRows) continue;
      if (request.cluster_id) {
        await conn.execute(
          `UPDATE clusters SET status='offered'
           WHERE id=? AND reserved_recycler_profile_id IS NULL
             AND status IN ('forming','eligible','offered')`,
          [request.cluster_id]
        );
      }
      await conn.execute(
        `INSERT INTO fallback_decisions (recycler_request_id,decision,available_qty_kg,notes)
         VALUES (?,'deadline_reached',?,'Initial request deadline reached')`,
        [request.id, available]
      );

      const recyclerMessage = `Only ${available} kg is available against your ${request.requested_qty_kg} kg request. Choose whether to continue waiting or close the request.`;
      await conn.execute(
        'INSERT INTO notifications (user_id,title,message,type) VALUES (?,?,?,?)',
        [request.recycler_user_id, 'Fallback decision required', recyclerMessage, 'fallback']
      );
      liveNotifications.push({ userId: request.recycler_user_id, title: 'Fallback decision required', message: recyclerMessage, type: 'fallback' });

      if (request.cluster_id) {
        const [collectors] = await conn.execute(
          `SELECT DISTINCT l.collector_id
           FROM cluster_members cm JOIN waste_lots l ON l.id=cm.lot_id
           WHERE cm.cluster_id=?`,
          [request.cluster_id]
        );
        for (const collector of collectors) {
          const message = `A recycler request for your ${available} kg ${request.quality_grade} material cluster has reached its 10-day decision point.`;
          await conn.execute(
            'INSERT INTO notifications (user_id,title,message,type) VALUES (?,?,?,?)',
            [collector.collector_id, 'Recycler request update', message, 'fallback']
          );
          liveNotifications.push({ userId: collector.collector_id, title: 'Recycler request update', message, type: 'fallback' });
        }
      }
    }

    await conn.commit();
    for (const notification of liveNotifications) {
      io?.to(`user:${notification.userId}`).emit('notification', notification);
    }
  } catch (error) {
    await conn.rollback();
    console.error('Fallback check failed:', error.message);
  } finally {
    conn.release();
  }
}

module.exports = {
  start(io) {
    return cron.schedule('*/15 * * * *', () => runFallbackCheck(io), { noOverlap: true });
  },
  runFallbackCheck
};

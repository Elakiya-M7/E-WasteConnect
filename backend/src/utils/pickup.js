async function createPickup(conn, clusterId, recyclerProfileId) {
  const [pickup] = await conn.execute(
    `INSERT INTO pickups (cluster_id,recycler_profile_id,status) VALUES (?,?,'scheduled')`,
    [clusterId,recyclerProfileId]
  );
  const [lots] = await conn.execute(
    `SELECT DISTINCT l.id lot_id FROM cluster_members cm
     JOIN waste_lots l ON l.id=cm.lot_id
     JOIN clusters c ON c.id=cm.cluster_id
     WHERE cm.cluster_id=? AND l.material_id=c.material_id AND l.quality_grade=c.quality_grade
       AND (l.status IN ('available','clustered')
         OR (l.status='reserved' AND c.reserved_recycler_profile_id=?))
     FOR UPDATE`,
    [clusterId,recyclerProfileId]
  );
  if (!lots.length) throw Object.assign(new Error('No eligible collector lots remain in this cluster'), { status:409 });
  for (const lot of lots) {
    await conn.execute(
      `UPDATE waste_lots SET status='reserved' WHERE id=? AND status IN ('available','clustered')`,
      [lot.lot_id]
    );
  }
  return pickup.insertId;
}

module.exports = { createPickup };

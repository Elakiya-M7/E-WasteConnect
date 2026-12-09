
function eligibleClusterQuantitySql(clusterAlias = 'c', requestAlias = 'rr') {
  return `COALESCE((
    SELECT SUM(cm.contribution_kg)
    FROM cluster_members cm
    JOIN clusters quantity_c ON quantity_c.id = cm.cluster_id
    JOIN waste_lots l ON l.id = cm.lot_id
    WHERE quantity_c.id = ${clusterAlias}.id
      AND quantity_c.material_id = ${requestAlias}.material_id
      AND quantity_c.quality_grade = ${requestAlias}.quality_grade
      AND l.material_id = ${requestAlias}.material_id
      AND l.quality_grade = ${requestAlias}.quality_grade
      AND l.quality_grade = quantity_c.quality_grade
      AND NOT EXISTS (
        SELECT 1
        FROM cluster_members incompatible_cm
        JOIN waste_lots incompatible_l ON incompatible_l.id = incompatible_cm.lot_id
        WHERE incompatible_cm.cluster_id = quantity_c.id
          AND (
            incompatible_l.material_id <> quantity_c.material_id
            OR incompatible_l.quality_grade <> quantity_c.quality_grade
          )
      )
      AND (
        l.status IN ('available', 'clustered')
        OR (
          l.status = 'reserved'
          AND quantity_c.reserved_recycler_profile_id = ${requestAlias}.recycler_profile_id
        )
      )
  ), 0)`;
}

function clusterMaterialIdSql(clusterAlias = 'c') {
  return `(SELECT l.material_id
    FROM cluster_members cm
    JOIN waste_lots l ON l.id = cm.lot_id
    WHERE cm.cluster_id = ${clusterAlias}.id
    ORDER BY cm.id
    LIMIT 1)`;
}

module.exports = { eligibleClusterQuantitySql, clusterMaterialIdSql };

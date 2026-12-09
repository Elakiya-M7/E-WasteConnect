
function eligibleClusterQuantitySql(clusterAlias = 'c', requestAlias = 'rr') {
  return `COALESCE((
    SELECT SUM(cm.contribution_kg)
    FROM cluster_members cm
    JOIN waste_lots l ON l.id = cm.lot_id
    WHERE cm.cluster_id = ${clusterAlias}.id
      AND ${clusterAlias}.material_id = ${requestAlias}.material_id
      AND ${clusterAlias}.quality_grade = ${requestAlias}.quality_grade
      AND l.material_id = ${requestAlias}.material_id
      AND l.quality_grade = ${requestAlias}.quality_grade
      AND l.quality_grade = ${clusterAlias}.quality_grade
      AND NOT EXISTS (
        SELECT 1
        FROM cluster_members incompatible_cm
        JOIN waste_lots incompatible_l ON incompatible_l.id = incompatible_cm.lot_id
        JOIN clusters incompatible_c ON incompatible_c.id = incompatible_cm.cluster_id
        WHERE incompatible_cm.cluster_id = ${clusterAlias}.id
          AND (
            incompatible_l.material_id <> incompatible_c.material_id
            OR incompatible_l.quality_grade <> incompatible_c.quality_grade
          )
      )
      AND (
        l.status IN ('available', 'clustered')
        OR (
          l.status = 'reserved'
          AND ${clusterAlias}.reserved_recycler_profile_id = ${requestAlias}.recycler_profile_id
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

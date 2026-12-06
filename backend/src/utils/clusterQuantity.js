function eligibleClusterQuantitySql(clusterAlias = 'c', requestAlias = 'rr') {
  return `COALESCE((
    SELECT SUM(cm.contribution_kg)
    FROM cluster_members cm
    JOIN waste_lots l ON l.id=cm.lot_id
    WHERE cm.cluster_id=${clusterAlias}.id
      AND l.material_id=${clusterAlias}.material_id
      AND l.quality_grade=${clusterAlias}.quality_grade
      AND (
        l.status IN ('available','clustered')
        OR (l.status='reserved' AND ${clusterAlias}.reserved_recycler_profile_id=${requestAlias}.recycler_profile_id)
      )
  ),0)`;
}

module.exports = { eligibleClusterQuantitySql };

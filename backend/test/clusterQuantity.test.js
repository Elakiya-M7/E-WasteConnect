const test = require('node:test');
const assert = require('node:assert/strict');
const { eligibleClusterQuantitySql } = require('../src/utils/clusterQuantity');

test('eligible quantity uses a local cluster alias in its nested subquery', () => {
  const sql = eligibleClusterQuantitySql('c', 'rr');
  const notExistsStart = sql.indexOf('AND NOT EXISTS (');
  assert.notEqual(notExistsStart, -1);
  const notExistsEnd = sql.indexOf('\n      )', notExistsStart);
  assert.notEqual(notExistsEnd, -1);
  const notExistsSql = sql.slice(notExistsStart, notExistsEnd);

  assert.match(sql, /JOIN clusters quantity_c ON quantity_c\.id = cm\.cluster_id/);
  assert.match(sql, /WHERE quantity_c\.id = c\.id/);
  assert.match(notExistsSql, /incompatible_cm\.cluster_id = quantity_c\.id/);
  assert.match(notExistsSql, /incompatible_l\.material_id <> quantity_c\.material_id/);
  assert.match(notExistsSql, /incompatible_l\.quality_grade <> quantity_c\.quality_grade/);
  assert.doesNotMatch(notExistsSql, /\bc\./);
  assert.doesNotMatch(sql, /\bc\.(material_id|quality_grade|reserved_recycler_profile_id)\b/);
  assert.match(sql, /SUM\(cm\.contribution_kg\)/);
  assert.match(sql, /l\.status IN \('available', 'clustered'\)/);
  assert.match(sql, /quantity_c\.reserved_recycler_profile_id = rr\.recycler_profile_id/);
});

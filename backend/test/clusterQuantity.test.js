const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { eligibleClusterQuantitySql } = require('../src/utils/clusterQuantity');

test('eligible quantity uses a local cluster alias in its nested subquery', () => {
  const sql = eligibleClusterQuantitySql('c', 'rr', true);
  const notExistsStart = sql.indexOf('AND NOT EXISTS (');
  assert.notEqual(notExistsStart, -1);
  const notExistsEnd = sql.indexOf('\n      )', notExistsStart);
  assert.notEqual(notExistsEnd, -1);
  const notExistsSql = sql.slice(notExistsStart, notExistsEnd);

  assert.match(sql, /JOIN clusters quantity_c ON quantity_c\.id = cm\.cluster_id/);
  assert.match(sql, /WHERE quantity_c\.id = c\.id/);
  assert.match(sql, /l\.material_id = quantity_c\.material_id/);
  assert.match(sql, /l\.quality_grade = quantity_c\.quality_grade/);
  assert.match(notExistsSql, /incompatible_cm\.cluster_id = quantity_c\.id/);
  assert.match(notExistsSql, /incompatible_l\.material_id <> quantity_c\.material_id/);
  assert.match(notExistsSql, /incompatible_l\.quality_grade <> quantity_c\.quality_grade/);
  assert.doesNotMatch(notExistsSql, /\bc\./);
  assert.doesNotMatch(sql, /\bc\.(material_id|quality_grade|reserved_recycler_profile_id)\b/);
  assert.doesNotMatch(sql, /\brr\./);
  assert.match(sql, /SUM\(cm\.contribution_kg\)/);
  assert.match(sql, /l\.status IN \('available', 'clustered'\)/);
  assert.match(sql, /quantity_c\.reserved_recycler_profile_id = \?/);
  assert.equal((sql.match(/\?/g) || []).length, 1);
});

test('all recycler quantity queries bind profiles in SQL placeholder order', () => {
  const routeSource = fs.readFileSync(require.resolve('../src/routes/recyclers'), 'utf8');
  const helperCalls = [...routeSource.matchAll(/eligibleClusterQuantitySql\(([^)]*)\)/g)];
  const getOffers = routeSource.slice(
    routeSource.indexOf("router.get('/offers'"),
    routeSource.indexOf("router.post('/offers/:id/respond'")
  );
  const createRequirementStart = routeSource.indexOf("router.post('/requirements'");
  const getRequirementsStart = routeSource.indexOf("router.get('/requirements'", createRequirementStart);
  const createRequirement = routeSource.slice(createRequirementStart, getRequirementsStart);
  const getRequirements = routeSource.slice(
    getRequirementsStart,
    routeSource.indexOf("router.get('/requirements/:id/history'", getRequirementsStart)
  );
  const decisionStart = routeSource.indexOf("router.post('/requirements/:id/decision'");
  const decision = routeSource.slice(decisionStart, routeSource.indexOf('\nrouter.', decisionStart + 1));

  assert.equal(helperCalls.length, 6);
  assert.ok(helperCalls.every(([, args]) => /,\s*true\s*$/.test(args)));

  assert.equal((getOffers.match(/\$\{eligibleQuantity\}/g) || []).length, 2);
  assert.ok(getOffers.indexOf('WHERE rr.recycler_profile_id=?') > getOffers.lastIndexOf('${eligibleQuantity}'));
  assert.ok(getOffers.includes('[profile.id, profile.id, profile.id]'));

  assert.ok(routeSource.includes("SELECT ${eligibleClusterQuantitySql('c','rr',true)} eligible_quantity_kg,"));
  assert.ok(routeSource.includes(`[profile.id,profile.id,
       requirement?.material_id || cluster.material_id,
       requirement?.quality_grade || cluster.quality_grade,
       cluster.id]`));
  assert.ok(routeSource.includes("ORDER BY ${eligibleClusterQuantitySql('c', 'rr', true)} DESC"));
  assert.ok(routeSource.includes('[profile.id, body.materialId, body.qualityGrade, profile.id]'));

  assert.ok(createRequirement.includes("SELECT ${eligibleClusterQuantitySql('c', 'rr', true)} eligible_quantity_kg"));
  assert.ok(createRequirement.includes('[profile.id,result.insertId,clusterId]'));

  assert.equal((getRequirements.match(/\$\{eligibleQuantity\}/g) || []).length, 3);
  assert.ok(getRequirements.indexOf('WHERE rr.recycler_profile_id=?') > getRequirements.lastIndexOf('${eligibleQuantity}'));
  assert.ok(getRequirements.includes('[profile.id,profile.id,profile.id,profile.id]'));

  assert.ok(decision.includes("SELECT ${eligibleClusterQuantitySql('c', 'rr', true)} eligible_quantity_kg"));
  assert.ok(decision.includes('[profile.id,request.id,cluster.id]'));
});

const test = require('node:test');
const assert = require('node:assert/strict');
const pool = require('../src/config/db');
const { eligibleClusterQuantitySql } = require('../src/utils/clusterQuantity');
const { runFallbackCheck } = require('../src/jobs/fallback');

function createConnection(requests, quantity = 7) {
  const calls = [];
  const conn = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, params = []) {
      calls.push({ sql, params });
      if (sql.includes('SELECT rr.*')) return [requests];
      if (sql.startsWith('SELECT COALESCE((')) {
        return [[{ eligible_quantity_kg: quantity }]];
      }
      if (sql.includes('SELECT DISTINCT l.collector_id')) return [[]];
      if (sql.includes('UPDATE recycler_requests')) return [{ affectedRows: 1 }];
      return [{ affectedRows: 1 }];
    }
  };
  return { conn, calls };
}

function expiredRequest(overrides = {}) {
  return {
    id: 21,
    recycler_profile_id: 8,
    recycler_user_id: 13,
    cluster_id: 34,
    cluster_matches_request: 1,
    material_id: 'paper',
    quality_grade: 'A',
    requested_qty_kg: 20,
    ...overrides
  };
}

test('fallback calculates eligible quantity in a separate parameterized cluster query', async () => {
  const { conn, calls } = createConnection([expiredRequest()]);
  const originalGetConnection = pool.getConnection;
  pool.getConnection = async () => conn;

  try {
    await runFallbackCheck();
  } finally {
    pool.getConnection = originalGetConnection;
  }

  const initialSelect = calls.find(({ sql }) => sql.includes('SELECT rr.*')).sql;
  assert.doesNotMatch(initialSelect, /eligibleClusterQuantitySql|SUM\(cm\.contribution_kg\)|eligible_quantity_kg/);

  const quantityQuery = calls.find(({ sql }) => sql.startsWith('SELECT COALESCE(('));
  assert.ok(quantityQuery);
  assert.ok(quantityQuery.sql.includes(eligibleClusterQuantitySql('c', 'rr', true)));
  assert.match(quantityQuery.sql, /FROM clusters c\s+WHERE c\.id = \?/);
  assert.deepEqual(quantityQuery.params, [8, 34]);
});

test('fallback treats a request without a cluster as zero eligible quantity', async () => {
  const { conn, calls } = createConnection([expiredRequest({ cluster_id: null })]);
  const originalGetConnection = pool.getConnection;
  pool.getConnection = async () => conn;

  try {
    await runFallbackCheck();
  } finally {
    pool.getConnection = originalGetConnection;
  }

  assert.equal(calls.some(({ sql }) => sql.startsWith('SELECT COALESCE((')), false);
  const fallbackUpdate = calls.find(({ sql }) => sql.includes('UPDATE recycler_requests'));
  assert.deepEqual(fallbackUpdate.params, [0, 21]);
});

const pool = require('../src/config/db');
const {
  decryptHandoverToken,
  encryptHandoverToken,
  hashHandoverToken
} = require('../src/utils/handoverToken');

async function main() {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute(
      `SELECT q.id,q.qr_token,q.qr_token_hash,q.qr_token_encrypted,
              l.collector_id,p.cluster_id
       FROM qr_handovers q
       JOIN pickups p ON p.id=q.pickup_id
       LEFT JOIN waste_lots l ON l.id=q.lot_id
       WHERE q.qr_token IS NOT NULL OR q.qr_token_encrypted IS NOT NULL
       FOR UPDATE`
    );
    for (const row of rows) {
      const token = row.qr_token_encrypted
        ? decryptHandoverToken(row.qr_token_encrypted)
        : row.qr_token;
      if (!token) throw new Error(`QR handover ${row.id} has no recoverable token`);
      const hash = hashHandoverToken(token);
      if (row.qr_token_hash && row.qr_token_hash !== hash) {
        throw new Error(`QR handover ${row.id} failed token integrity validation`);
      }
      await conn.execute(
        `UPDATE qr_handovers SET qr_token_hash=?,qr_token_encrypted=?,qr_token=NULL,
         collector_id=COALESCE(collector_id,?),cluster_id=COALESCE(cluster_id,?)
         WHERE id=?`,
        [hash,row.qr_token_encrypted || encryptHandoverToken(token),row.collector_id,row.cluster_id,row.id]
      );
    }
    await conn.commit();
    console.info(`Secured ${rows.length} existing handover token record(s).`);
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
    await pool.end();
  }
}

main().catch(error => {
  console.error('Could not securely migrate handover tokens:', error.message);
  process.exitCode = 1;
});

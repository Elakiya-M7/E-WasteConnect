
const mysql = require('mysql2/promise');
require('dotenv').config();

const dbHost = process.env.DB_HOST || 'localhost';
const dbSslSetting = process.env.DB_SSL;
let sslEnabled;

if (dbSslSetting == null) {
  sslEnabled = !['localhost', '127.0.0.1', '::1'].includes(dbHost.trim().toLowerCase());
} else {
  const normalizedSslSetting = dbSslSetting.trim().toLowerCase();
  if (['1', 'true', 'yes'].includes(normalizedSslSetting)) {
    sslEnabled = true;
  } else if (['0', 'false', 'no'].includes(normalizedSslSetting)) {
    sslEnabled = false;
  } else {
    throw new Error('DB_SSL must be set to true or false');
  }
}

const pool = mysql.createPool({
  host: dbHost,
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'ewaylink_db',

  ...(sslEnabled ? {
    ssl: {
      minVersion: 'TLSv1.2',
      rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false'
    }
  } : {}),

  waitForConnections: true,
  connectionLimit: 10,
  namedPlaceholders: false,
  allowPublicKeyRetrieval: true
});

module.exports = pool;

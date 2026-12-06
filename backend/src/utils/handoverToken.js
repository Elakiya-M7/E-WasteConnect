const crypto = require('crypto');

function getEncryptionKey() {
  const secret = process.env.QR_TOKEN_ENCRYPTION_KEY || process.env.JWT_SECRET;
  if (!secret) throw new Error('QR token encryption key is not configured');
  return crypto.createHash('sha256').update(secret).digest();
}

function generateHandoverToken() {
  return crypto.randomBytes(32).toString('hex');
}

function hashHandoverToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function encryptHandoverToken(token) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [iv.toString('hex'), cipher.getAuthTag().toString('hex'), ciphertext.toString('hex')].join('.');
}

function decryptHandoverToken(encryptedToken) {
  const [ivHex, tagHex, ciphertextHex] = encryptedToken.split('.');
  if (!ivHex || !tagHex || !ciphertextHex) throw new Error('Stored QR token is malformed');
  const decipher = crypto.createDecipheriv('aes-256-gcm', getEncryptionKey(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([
    decipher.update(Buffer.from(ciphertextHex, 'hex')),
    decipher.final()
  ]).toString('utf8');
}

module.exports = {
  decryptHandoverToken,
  encryptHandoverToken,
  generateHandoverToken,
  hashHandoverToken
};

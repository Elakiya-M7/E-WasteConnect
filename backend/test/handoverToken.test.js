const test = require('node:test');
const assert = require('node:assert/strict');

process.env.QR_TOKEN_ENCRYPTION_KEY = 'test-handover-token-encryption-key';
const {
  decryptHandoverToken,
  encryptHandoverToken,
  generateHandoverToken,
  hashHandoverToken
} = require('../src/utils/handoverToken');

test('handover tokens are unique, hashed, and recoverable from authenticated encryption', () => {
  const first = generateHandoverToken();
  const second = generateHandoverToken();
  const encrypted = encryptHandoverToken(first);

  assert.equal(first.length, 64);
  assert.notEqual(first, second);
  assert.notEqual(hashHandoverToken(first), first);
  assert.equal(decryptHandoverToken(encrypted), first);
});

test('tampered handover token ciphertext is rejected', () => {
  const encrypted = encryptHandoverToken(generateHandoverToken()).split('.');
  encrypted[1] = `${encrypted[1][0] === '0' ? '1' : '0'}${encrypted[1].slice(1)}`;

  assert.throws(() => decryptHandoverToken(encrypted.join('.')));
});

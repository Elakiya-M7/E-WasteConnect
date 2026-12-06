const test = require('node:test');
const assert = require('node:assert/strict');
const { extractVoiceDetails } = require('../src/utils/voiceExtraction');

const materials = [
  'Paper', 'Cardboard', 'PET Plastic', 'HDPE Plastic', 'Metal',
  'Glass', 'E-waste', 'Battery', 'Mixed Recyclables'
];

const cases = [
  ['En kitta 5 kg paper irukku.', 'Paper', 5],
  ['Rendu kilo old notebooks irukku.', 'Paper', 2],
  ['2.5 kg plastic bottle irukku.', 'PET Plastic', 2.5],
  ['500 grams cardboard irukku.', 'Cardboard', 0.5],
  ['Moonu kilo metal irukku.', 'Metal', 3],
  ['Two point five kg e-waste irukku.', 'E-waste', 2.5],
  ['Arai kilo paper irukku.', 'Paper', 0.5],
  ['En kitta paper irukku.', 'Paper', null],
  ['En kitta 3 kilo waste irukku.', null, 3]
];

for (const [transcript, material, quantityKg] of cases) {
  test(`extracts material and weight from "${transcript}"`, () => {
    const result = extractVoiceDetails(transcript, materials);
    assert.equal(result.extracted.material, material);
    assert.equal(result.extracted.quantityKg, quantityKg);
  });
}

test('keeps Battery distinct from E-waste', () => {
  const result = extractVoiceDetails('2 kg battery irukku', materials);
  assert.equal(result.extracted.material, 'Battery');
  assert.equal(result.extracted.quantityKg, 2);
});

test('extracts Tamil script number and material', () => {
  const result = extractVoiceDetails('இரண்டு கிலோ காகிதம்', materials);
  assert.equal(result.extracted.material, 'Paper');
  assert.equal(result.extracted.quantityKg, 2);
});

test('normalizes half and a half phrases', () => {
  assert.equal(extractVoiceDetails('Arai kilo paper', materials).extracted.quantityKg, 0.5);
  assert.equal(extractVoiceDetails('one and half kg paper', materials).extracted.quantityKg, 1.5);
});

test('does not return a material absent from the configured material list', () => {
  const result = extractVoiceDetails('5 kg cardboard', ['Paper', 'PET Plastic']);
  assert.equal(result.extracted.material, null);
  assert.equal(result.extracted.quantityKg, 5);
});

test('does not guess PET or HDPE for generic plastic', () => {
  const result = extractVoiceDetails('2 kg plastic', ['PET Plastic', 'HDPE Plastic']);
  assert.equal(result.extracted.material, null);
  assert.equal(result.extracted.quantityKg, 2);
});

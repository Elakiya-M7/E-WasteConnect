const NUMBER_WORDS = {
  zero: 0, one: 1, a: 1, an: 1, two: 2, rendu: 2, irandu: 2, rend: 2,
  three: 3, moonu: 3, moonru: 3, moonu: 3, four: 4, naangu: 4, nalu: 4,
  five: 5, anju: 5, ainthu: 5, ainju: 5, six: 6, aaru: 6, ezhu: 7,
  seven: 7, eight: 8, ettu: 8, nine: 9, pathu: 10, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70,
  eighty: 80, ninety: 90
};
Object.assign(NUMBER_WORDS, {
  ஒன்று: 1, ஒரு: 1, இரண்டு: 2, ரெண்டு: 2, மூன்று: 3, மூணு: 3,
  நான்கு: 4, நாலு: 4, ஐந்து: 5, அஞ்சு: 5, ஆறு: 6, ஏழு: 7,
  எட்டு: 8, ஒன்பது: 9, பத்து: 10, அரை: 0.5
});

const MATERIALS = [
  { names: ['Battery', 'batteries', 'battery', 'பேட்டரி', 'மின்கலம்'], exact: 'Battery' },
  { names: ['HDPE Plastic', 'hdpe', 'high density polyethylene'], exact: 'HDPE Plastic' },
  { names: ['PET Plastic', 'pet plastic', 'pet bottle', 'plastic bottle', 'பிளாஸ்டிக் பாட்டில்'], exact: 'PET Plastic' },
  { names: ['E-waste', 'e-waste', 'ewaste', 'electronic waste', 'electronics', 'charger', 'laptop waste', 'எலக்ட்ரானிக்', 'மின்னணு கழிவு'], exact: 'E-waste' },
  { names: ['Cardboard', 'cardboard', 'carton', 'cartons', 'cardboard box', 'கார்ட்போர்டு'], exact: 'Cardboard' },
  { names: ['Paper', 'paper', 'paper waste', 'notebook', 'notebooks', 'old book', 'old books', 'காகிதம்', 'காகித', 'நோட்டுப் புத்தகம்'], exact: 'Paper' },
  { names: ['Metal', 'metal', 'iron', 'steel', 'aluminium', 'aluminum', 'உலோகம்'], exact: 'Metal' },
  { names: ['Glass', 'glass', 'கண்ணாடி'], exact: 'Glass' },
  { names: ['Mixed Recyclables', 'mixed recyclables', 'mixed waste'], exact: 'Mixed Recyclables' },
  { names: ['Plastic', 'plastic', 'பிளாஸ்டிக்'], exact: 'Plastic' }
];

const QUALITY = [
  { terms: ['clean', 'சுத்தமான'], grade: 'clean' },
  { terms: ['sorted', 'sort pannina', 'பிரிக்கப்பட்ட'], grade: 'sorted' },
  { terms: ['mixed', 'கலந்த'], grade: 'mixed' },
  { terms: ['contaminated', 'அசுத்தமான'], grade: 'contaminated' }
];

function normalizeText(text) {
  return String(text || '').toLowerCase().replace(/[–—]/g, '-').replace(/\s+/g, ' ').trim();
}

function resolveMaterial(text, allowedMaterials) {
  const lowered = normalizeText(text);
  const allowed = new Map(allowedMaterials.map(name => [name.toLowerCase(), name]));

  for (const candidate of MATERIALS) {
    if (!candidate.names.some(term => lowered.includes(term.toLowerCase()))) continue;
    if (candidate.exact === 'Plastic') {
      return allowed.get('plastic') || null;
    }
    return allowed.get(candidate.exact.toLowerCase()) || null;
  }
  return null;
}

function parseWordNumber(expression) {
  let text = normalizeText(expression);
  for (const [word, value] of Object.entries(NUMBER_WORDS)) {
    if (/^[\u0B80-\u0BFF]+$/.test(word)) {
      text = text.replace(new RegExp(word, 'g'), value === 0.5 ? 'half' : String(value));
    }
  }
  if (/^\d+(?:\.\d+)?$/.test(text)) return Number(text);
  text = text
    .replace(/[.,]/g, ' ')
    .replace(/\b(and|a)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  if (text === 'arai' || text === 'half') return 0.5;

  const point = text.match(/^([a-z]+)\s+point\s+([a-z]+)$/);
  if (point && NUMBER_WORDS[point[1]] !== undefined && NUMBER_WORDS[point[2]] !== undefined) {
    return Number(`${NUMBER_WORDS[point[1]]}.${NUMBER_WORDS[point[2]]}`);
  }
  if (/^(one|oru)\s+half$/.test(text)) return 1.5;

  const words = text.split(' ');
  if (words.length === 1 && NUMBER_WORDS[words[0]] !== undefined) return NUMBER_WORDS[words[0]];
  if (words.length === 2 && NUMBER_WORDS[words[0]] !== undefined && NUMBER_WORDS[words[1]] !== undefined) {
    const first = NUMBER_WORDS[words[0]];
    const second = NUMBER_WORDS[words[1]];
    if (second === 10 || second === 20 || second === 30 || second === 40 || second === 50 ||
        second === 60 || second === 70 || second === 80 || second === 90) return first + second;
  }
  return null;
}

function extractQuantity(text) {
  const unitPattern = /(?:kilograms?|kilos?|kgs?|kg|grams?|gram|g|கிலோகிராம்|கிலோ|கிராம்)/giu;
  let unitMatch;
  let chosen = null;
  let chosenUnit = null;
  while ((unitMatch = unitPattern.exec(text)) !== null) {
    const prefix = text.slice(Math.max(0, unitMatch.index - 55), unitMatch.index).trim();
    const numeric = prefix.match(/(\d+(?:\.\d+)?)\s*$/);
    let amount = numeric ? Number(numeric[1]) : null;
    if (amount === null) {
      const wordExpression = prefix.match(/((?:one|a|an|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|rendu|irandu|rend|moon[u]?|moonru|naangu|nalu|anju|ainthu|ainju|aaru|ezhu|ettu|pathu|arai|half|oru|ஒன்று|ஒரு|இரண்டு|ரெண்டு|மூன்று|மூணு|நான்கு|நாலு|ஐந்து|அஞ்சு|ஆறு|ஏழு|எட்டு|ஒன்பது|பத்து|அரை)(?:\s+(?:and|a|point)\s+(?:a\s+)?(?:one|two|three|four|five|six|seven|eight|nine|ten|half|ஒன்று|இரண்டு|மூன்று|நான்கு|ஐந்து))?)\s*$/i);
      if (wordExpression) amount = parseWordNumber(wordExpression[1]);
    }
    if (amount === null || !Number.isFinite(amount) || amount <= 0) continue;
    const unit = unitMatch[0].toLowerCase();
    const grams = /^(?:g|gram|grams|கிராம்)$/i.test(unit);
    const kilograms = grams ? amount / 1000 : amount;
    if (kilograms > 0) {
      chosen = Number(kilograms.toFixed(3));
      chosenUnit = grams ? 'g' : 'kg';
    }
  }
  return chosen === null ? null : { quantityKg: chosen, unit: chosenUnit };
}

function extractQuality(text) {
  const lowered = normalizeText(text);
  const match = QUALITY.find(item => item.terms.some(term => lowered.includes(term)));
  return match?.grade || null;
}

function extractVoiceDetails(text, allowedMaterials) {
  const transcript = normalizeText(text);
  const material = resolveMaterial(transcript, allowedMaterials);
  const weight = extractQuantity(transcript);
  const qualityGrade = extractQuality(transcript);
  return {
    extracted: { material, quantityKg: weight?.quantityKg ?? null, weightUnit: weight?.unit ?? null, qualityGrade, text: String(text || '').trim() },
    uncertain: !material || weight === null,
    message: 'Review the extracted details before creating your waste lot.'
  };
}

module.exports = { extractVoiceDetails };

const SYNONYMS = {
  purse: 'wallet',
  billfold: 'wallet',
  cardholder: 'wallet',
  cellphone: 'phone',
  smartphone: 'phone',
  mobile: 'phone',
  iphone: 'phone',
  galaxy: 'phone',
  laptop: 'computer',
  macbook: 'laptop',
  notebook: 'laptop',
  earbuds: 'headphones',
  airpods: 'headphones',
  headset: 'headphones',
  specs: 'glasses',
  eyeglasses: 'glasses',
  sunglasses: 'glasses',
  rucksack: 'backpack',
  bag: 'backpack',
  suitcase: 'luggage',
  keychain: 'keys',
  fob: 'keys',
  passport: 'id',
  license: 'id',
};

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let curr = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

export function normalizeToken(token) {
  const clean = token.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!clean) return '';
  return SYNONYMS[clean] || clean;
}

export function tokenize(text) {
  if (!text) return [];
  return String(text)
    .toLowerCase()
    .split(/[\s,.;:!?()/_-]+/)
    .map(normalizeToken)
    .filter((t) => t.length >= 2);
}

export function fuzzyTokenOverlap(tokensA, tokensB) {
  if (!tokensA.length || !tokensB.length) return 0;
  const setB = [...new Set(tokensB)];
  const setA = [...new Set(tokensA)];
  let hits = 0;
  for (const a of setA) {
    if (setB.includes(a)) {
      hits += 1;
      continue;
    }
    const maxDist = a.length >= 6 ? 2 : a.length >= 4 ? 1 : 0;
    if (maxDist > 0 && setB.some((b) => Math.abs(a.length - b.length) <= maxDist && levenshtein(a, b) <= maxDist)) {
      hits += 0.8;
    }
  }
  return Math.min(1, hits / Math.max(1, Math.min(setA.length, setB.length)));
}

export function computeItemMatch(lostItem, foundItem) {
  const lostTitleTokens = tokenize(lostItem.title);
  const foundTitleTokens = tokenize(foundItem.title);
  const titleSim = fuzzyTokenOverlap(lostTitleTokens, foundTitleTokens);

  const lostCat = normalizeToken(lostItem.category || '');
  const foundCat = normalizeToken(foundItem.category || '');
  const categoryScore = lostCat && foundCat && lostCat === foundCat ? 1 : 0;

  const lostColor = normalizeToken(lostItem.color || '');
  const foundColor = normalizeToken(foundItem.color || '');
  const colorMatch = lostColor && foundColor ? (lostColor === foundColor ? 1 : 0) : 0.35;

  const lostBrand = normalizeToken(lostItem.brand || '');
  const foundBrand = normalizeToken(foundItem.brand || '');
  const brandMatch = lostBrand && foundBrand ? (lostBrand === foundBrand || levenshtein(lostBrand, foundBrand) <= 1 ? 1 : 0) : 0.35;
  const colorBrandScore = (colorMatch + brandMatch) / 2;

  const lostLocTokens = tokenize(lostItem.location_lost || '');
  const foundLocTokens = tokenize(foundItem.location_found || '');
  const locationScore = fuzzyTokenOverlap(lostLocTokens, foundLocTokens);

  const lostDescTokens = tokenize(`${lostItem.title} ${lostItem.description}`);
  const foundDescTokens = tokenize(`${foundItem.title} ${foundItem.description}`);
  const descriptionScore = fuzzyTokenOverlap(lostDescTokens, foundDescTokens);

  // Date bonus: found on or after lost date within 30 days
  let dateScore = 0.5;
  if (lostItem.date_lost && foundItem.date_found) {
    const dLost = Date.parse(lostItem.date_lost);
    const dFound = Date.parse(foundItem.date_found);
    if (!Number.isNaN(dLost) && !Number.isNaN(dFound)) {
      const diffDays = (dFound - dLost) / (1000 * 60 * 60 * 24);
      if (diffDays >= -1 && diffDays <= 14) dateScore = 1;
      else if (diffDays > 14 && diffDays <= 45) dateScore = 0.7;
      else if (diffDays < -1) dateScore = 0.2;
    }
  }

  const weighted =
    categoryScore * 0.25 +
    titleSim * 0.25 +
    descriptionScore * 0.20 +
    colorBrandScore * 0.15 +
    locationScore * 0.10 +
    dateScore * 0.05;

  const totalScore = Math.round(weighted * 1000) / 10;

  const reasons = [];
  if (categoryScore === 1) reasons.push(`Same category (${foundItem.category})`);
  if (titleSim >= 0.5) reasons.push(`Strong item name similarity (${Math.round(titleSim * 100)}%)`);
  if (colorMatch === 1) reasons.push(`Color matches (${foundItem.color})`);
  if (brandMatch === 1) reasons.push(`Brand matches (${foundItem.brand})`);
  if (locationScore >= 0.4) reasons.push(`Location overlap (${foundItem.location_found})`);
  if (descriptionScore >= 0.4) reasons.push(`Matching description keywords`);

  const breakdown = {
    categoryScore: Math.round(categoryScore * 100),
    titleScore: Math.round(titleSim * 100),
    descriptionScore: Math.round(descriptionScore * 100),
    colorBrandScore: Math.round(colorBrandScore * 100),
    locationScore: Math.round(locationScore * 100),
    dateScore: Math.round(dateScore * 100),
    reasons,
    explanation: reasons.length
      ? reasons.join('; ')
      : 'Partial keyword/attribute similarity detected; verify details carefully.',
  };

  return { matchScore: totalScore, breakdown };
}

export function recomputeMatchesForLostItem(db, lostItemId, minScore = 35) {
  const lostItem = db.prepare('SELECT * FROM lost_items WHERE id = ?').get(lostItemId);
  if (!lostItem) return [];

  const foundItems = db
    .prepare("SELECT * FROM found_items WHERE status IN ('available', 'matched')")
    .all();

  const upsert = db.prepare(`
    INSERT INTO item_matches (lost_item_id, found_item_id, match_score, score_breakdown, status)
    VALUES (?, ?, ?, ?, 'suggested')
    ON CONFLICT(lost_item_id, found_item_id) DO UPDATE SET
      match_score = excluded.match_score,
      score_breakdown = excluded.score_breakdown
  `);

  const results = [];
  for (const found of foundItems) {
    const { matchScore, breakdown } = computeItemMatch(lostItem, found);
    if (matchScore >= minScore) {
      upsert.run(lostItem.id, found.id, matchScore, JSON.stringify(breakdown));
      results.push({ lostItem, foundItem: found, matchScore, breakdown });
    }
  }

  if (results.length > 0 && lostItem.status === 'open') {
    db.prepare("UPDATE lost_items SET status = 'matched', updated_at = datetime('now') WHERE id = ?").run(lostItem.id);
  }

  return results.sort((a, b) => b.matchScore - a.matchScore);
}

export function recomputeMatchesForFoundItem(db, foundItemId, minScore = 35) {
  const foundItem = db.prepare('SELECT * FROM found_items WHERE id = ?').get(foundItemId);
  if (!foundItem) return [];

  const lostItems = db
    .prepare("SELECT * FROM lost_items WHERE status IN ('open', 'matched')")
    .all();

  const upsert = db.prepare(`
    INSERT INTO item_matches (lost_item_id, found_item_id, match_score, score_breakdown, status)
    VALUES (?, ?, ?, ?, 'suggested')
    ON CONFLICT(lost_item_id, found_item_id) DO UPDATE SET
      match_score = excluded.match_score,
      score_breakdown = excluded.score_breakdown
  `);

  const results = [];
  for (const lost of lostItems) {
    const { matchScore, breakdown } = computeItemMatch(lost, foundItem);
    if (matchScore >= minScore) {
      upsert.run(lost.id, foundItem.id, matchScore, JSON.stringify(breakdown));
      results.push({ lostItem: lost, foundItem, matchScore, breakdown });
    }
  }

  if (results.length > 0 && foundItem.status === 'available') {
    db.prepare("UPDATE found_items SET status = 'matched', updated_at = datetime('now') WHERE id = ?").run(foundItem.id);
  }

  return results.sort((a, b) => b.matchScore - a.matchScore);
}

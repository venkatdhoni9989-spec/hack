import { levenshtein, normalizeToken } from './matchingService.js';

const DOMAIN_VOCAB = [
  'lost', 'found', 'report', 'submit', 'match', 'score', 'confidence', 'percentage',
  'verification', 'verify', 'ownership', 'claim', 'prove', 'answer', 'question',
  'recovery', 'pickup', 'pick', 'code', 'shipping', 'courier', 'collect', 'retrieve',
  'update', 'edit', 'modify', 'close', 'privacy', 'contact', 'email', 'phone',
  'complaint', 'dispute', 'escalate', 'human', 'agent', 'support', 'ticket',
  'status', 'hours', 'retention', 'days', 'csat', 'rating', 'feedback', 'policy',
];

export function correctWordSpelling(word) {
  const clean = word.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!clean || clean.length < 3) return clean;
  if (DOMAIN_VOCAB.includes(clean)) return normalizeToken(clean);
  let best = clean;
  let bestDist = Infinity;
  for (const vocabWord of DOMAIN_VOCAB) {
    const maxAllowed = vocabWord.length >= 7 ? 2 : 1;
    if (Math.abs(clean.length - vocabWord.length) > maxAllowed) continue;
    const d = levenshtein(clean, vocabWord);
    if (d <= maxAllowed && d < bestDist) {
      bestDist = d;
      best = vocabWord;
    }
  }
  return normalizeToken(best);
}

export function retrieveRagDocuments(db, query, limit = 3) {
  const docs = db.prepare('SELECT * FROM rag_documents').all();
  if (!query || !docs.length) return [];

  const rawTokens = String(query)
    .toLowerCase()
    .split(/[\s,.;:!?()/_-]+/)
    .filter((t) => t.length >= 2);
  const correctedTokens = [...new Set(rawTokens.map(correctWordSpelling).filter(Boolean))];

  const scored = docs.map((doc) => {
    const haystack = `${doc.title} ${doc.category} ${doc.keywords} ${doc.content}`.toLowerCase();
    const docTokens = [...new Set(haystack.split(/[\s,.;:!?()/_-]+/).map(normalizeToken).filter(Boolean))];

    let score = 0;
    for (const qt of correctedTokens) {
      if (doc.title.toLowerCase().includes(qt)) score += 3.0;
      if (doc.keywords.toLowerCase().includes(qt)) score += 2.5;
      if (docTokens.includes(qt)) {
        score += 1.5;
      } else {
        // fuzzy fallback on doc tokens
        const fuzzyHit = docTokens.some(
          (dt) => qt.length >= 5 && Math.abs(dt.length - qt.length) <= 1 && levenshtein(qt, dt) <= 1
        );
        if (fuzzyHit) score += 1.0;
      }
    }

    return {
      doc_key: doc.doc_key,
      title: doc.title,
      category: doc.category,
      content: doc.content,
      relevanceScore: Math.round(score * 10) / 10,
    };
  });

  return scored
    .filter((d) => d.relevanceScore > 0)
    .sort((a, b) => b.relevanceScore - a.relevanceScore)
    .slice(0, limit);
}

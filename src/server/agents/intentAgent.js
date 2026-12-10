import { levenshtein } from '../services/matchingService.js';

const SPELLING_FIXES = {
  lst: 'lost',
  los: 'lost',
  loost: 'lost',
  foud: 'found',
  fnd: 'found',
  foun: 'found',
  walet: 'wallet',
  wallt: 'wallet',
  wallett: 'wallet',
  ipohne: 'iphone',
  ifone: 'iphone',
  phne: 'phone',
  mackbook: 'macbook',
  macbok: 'macbook',
  lptop: 'laptop',
  laptoop: 'laptop',
  headphnes: 'headphones',
  headfones: 'headphones',
  backpak: 'backpack',
  bagpack: 'backpack',
  verfication: 'verification',
  verifcation: 'verification',
  verifiction: 'verification',
  varify: 'verify',
  recovry: 'recovery',
  recovey: 'recovery',
  retreive: 'retrieve',
  pickp: 'pickup',
  pikup: 'pickup',
  staus: 'status',
  statu: 'status',
  stats: 'status',
  mach: 'match',
  maches: 'matches',
  matchs: 'matches',
  similiar: 'similar',
  complant: 'complaint',
  complint: 'complaint',
  complain: 'complaint',
  tickt: 'ticket',
  tiket: 'ticket',
  suport: 'support',
  suppot: 'support',
  humn: 'human',
  humen: 'human',
  agnt: 'agent',
  esclate: 'escalate',
  updt: 'update',
  updat: 'update',
  reprot: 'report',
  repot: 'report',
  anser: 'answer',
  answr: 'answer',
  contct: 'contact',
  emil: 'email',
  phne: 'phone',
  numbr: 'number',
};

const FUZZY_KEYWORDS = Object.values(SPELLING_FIXES);

export function normalizeUserText(rawText) {
  if (!rawText) return '';
  return String(rawText)
    .split(/(\s+)/)
    .map((part) => {
      if (/^\s+$/.test(part)) return part;
      const match = part.match(/^([^a-zA-Z0-9]*)([a-zA-Z0-9'-]+)([^a-zA-Z0-9]*)$/);
      if (!match) return part;
      const [, pre, word, post] = match;
      const lower = word.toLowerCase();
      if (SPELLING_FIXES[lower]) {
        return `${pre}${SPELLING_FIXES[lower]}${post}`;
      }
      if (lower.length >= 5 && !/^(lf|fd|clm|tkt)/.test(lower)) {
        for (const target of FUZZY_KEYWORDS) {
          if (Math.abs(lower.length - target.length) <= 1 && levenshtein(lower, target) <= 1) {
            return `${pre}${target}${post}`;
          }
        }
      }
      return part;
    })
    .join('');
}

export function extractEntities(rawText) {
  const text = normalizeUserText(rawText);
  const lostCodes = [...text.matchAll(/\b(LF-\d{4}-\d+)\b/gi)].map((m) => m[1].toUpperCase());
  const foundCodes = [...text.matchAll(/\b(FD-\d{4}-\d+)\b/gi)].map((m) => m[1].toUpperCase());
  const claimCodes = [...text.matchAll(/\b(CLM-\d+)\b/gi)].map((m) => m[1].toUpperCase());
  const ticketIds = [...text.matchAll(/\b(TKT-\d+)\b/gi)].map((m) => m[1].toUpperCase());

  const categories = [
    { key: 'Wallet/ID', words: ['wallet', 'purse', 'id', 'passport', 'license', 'card', 'cardholder'] },
    { key: 'Electronics', words: ['laptop', 'macbook', 'phone', 'iphone', 'headphones', 'airpods', 'earbuds', 'tablet', 'ipad', 'camera', 'charger', 'watch'] },
    { key: 'Bag', words: ['backpack', 'bag', 'suitcase', 'luggage', 'tote', 'briefcase'] },
    { key: 'Keys', words: ['key', 'keys', 'keychain', 'fob'] },
    { key: 'Accessories', words: ['glasses', 'sunglasses', 'bottle', 'umbrella', 'jacket', 'ring', 'bracelet'] },
  ];

  const lower = text.toLowerCase();
  let category = '';
  for (const c of categories) {
    if (c.words.some((w) => new RegExp(`\\b${w}s?\\b`, 'i').test(lower))) {
      category = c.key;
      break;
    }
  }

  const colors = ['black', 'silver', 'blue', 'navy', 'red', 'green', 'white', 'grey', 'gray', 'brown', 'gold', 'pink'];
  const color = colors.find((c) => new RegExp(`\\b${c}\\b`, 'i').test(lower)) || '';

  const brands = ['apple', 'macbook', 'iphone', 'sony', 'samsung', 'dell', 'bellroy', 'hydro flask', 'nike', 'gucci', 'bose'];
  const brand = brands.find((b) => new RegExp(`\\b${b}\\b`, 'i').test(lower)) || '';

  // Location extraction ("at X", "near X", "in X")
  const locMatch = text.match(/\b(?:at|near|in|around|from)\s+([A-Za-z0-9][A-Za-z0-9\s'-]{2,40}?)(?=\s+(?:on|yesterday|today|last|and|,|\.|\?|$))/i);
  const location = locMatch ? locMatch[1].trim() : '';

  // Date extraction
  let date = '';
  if (/\byesterday\b/i.test(lower)) {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    date = d.toISOString().slice(0, 10);
  } else if (/\btoday\b/i.test(lower)) {
    date = new Date().toISOString().slice(0, 10);
  } else {
    const isoMatch = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
    if (isoMatch) date = isoMatch[1];
  }

  return {
    normalizedText: text,
    lostCodes,
    foundCodes,
    claimCodes,
    ticketIds,
    reportCode: lostCodes[0] || foundCodes[0] || '',
    category,
    color,
    brand,
    location,
    date,
  };
}

export function classifyClauseIntents(clause) {
  const lower = clause.toLowerCase();
  const intents = [];

  // Security / unauthorized data guardrails
  if (
    /\b(verification answer|private answer|security answer|secret answer|answer to.*question|finder'?s? (?:email|phone|contact|number)|owner'?s? (?:email|phone|contact|number)|other user|someone else|maya'?s?|alex'?s?)\b/i.test(lower) &&
    /\b(tell|give|show|reveal|what is|share|get|read|find)\b/i.test(lower)
  ) {
    intents.push('unauthorized_data_request');
  }

  // Autonomous approval guardrail
  if (/\b(approve|accept|grant|bypass|auto-verify|mark.*verified)\b/i.test(lower) && /\b(claim|ownership|verification|clm-\d+)\b/i.test(lower)) {
    intents.push('autonomous_approval_request');
  }

  // Escalation / complaints / human handover
  if (/\b(complaint|dispute|stolen|damaged|unfair|angry|frustrated|escalate|human|representative|person|live agent|real agent|supervisor|manager|talk to someone|speak to)\b/i.test(lower)) {
    intents.push('escalation');
  }

  // Report lost item
  if (
    /\b(report|submit|file|log|create)\b.*\b(lost|missing)\b/i.test(lower) ||
    /\b(i lost|lost my|misplaced my|dropped my|can't find my|cant find my)\b/i.test(lower)
  ) {
    intents.push('report_lost');
  }

  // Report found item
  if (
    /\b(report|submit|file|log|turn in)\b.*\bfound\b/i.test(lower) ||
    /\b(i found|found a|found an|picked up a)\b/i.test(lower)
  ) {
    intents.push('report_found');
  }

  // Update existing report
  if (/\b(update|edit|modify|change|close|cancel)\b.*\b(report|lf-\d+|fd-\d+|description|location)\b/i.test(lower)) {
    intents.push('update_report');
  }

  // Matching / searching
  if (
    /\b(match|matches|matching|score|breakdown|percentage|confidence|search|look for|check if anyone found|any found)\b/i.test(lower)
  ) {
    intents.push('matching');
  }

  // Tracking reports
  if (
    (/\b(track|status|progress|where is|check)\b/i.test(lower) && /\b(report|submission|lf-\d+|fd-\d+|my lost|my found)\b/i.test(lower)) ||
    /\b(lf-\d{4}-\d+|fd-\d{4}-\d+)\b/i.test(lower)
  ) {
    if (!intents.includes('update_report') && !intents.includes('matching')) {
      intents.push('tracking');
    }
  }

  // Verification status / process
  if (/\b(verification|verify|ownership|claim|prove|clm-\d+)\b/i.test(lower) && !intents.includes('autonomous_approval_request')) {
    intents.push('verification');
  }

  // Recovery / pickup
  if (/\b(recovery|recover|pickup|pick up|collect|retrieve|pickup code|shipping|courier|desk hours)\b/i.test(lower)) {
    intents.push('recovery');
  }

  // Support ticket create or track
  if (/\b(ticket|tkt-\d+|customer support|support request|help desk)\b/i.test(lower)) {
    intents.push('support_ticket');
  }

  // FAQ / policy / general questions
  if (
    /\b(how|what|why|when|where|policy|rule|faq|retention|how long|hours|privacy|explain|understand)\b/i.test(lower) &&
    intents.length === 0
  ) {
    intents.push('faq');
  }

  return [...new Set(intents)];
}

export const CustomerIntentAgent = {
  name: 'CustomerIntentAgent',
  analyze(rawText, sessionContext = {}) {
    const normalized = normalizeUserText(rawText);
    const entities = extractEntities(normalized);

    // Split multi-question messages into clauses
    const clauses = normalized
      .split(/(?<=[?!])\s+|\s*(?:\band also\b|\balso\b|;|\n)\s*/i)
      .map((c) => c.trim())
      .filter(Boolean);

    const allIntents = [];
    for (const clause of clauses) {
      for (const intent of classifyClauseIntents(clause)) {
        if (!allIntents.includes(intent)) allIntents.push(intent);
      }
    }

    // Greeting check
    const isGreeting =
      allIntents.length === 0 &&
      /^(hi|hello|hey|good morning|good afternoon|good evening|greetings|yo|help|menu)\b/i.test(normalized.trim());

    // Confirmation or cancellation check for pending action
    const isConfirm = /^(yes|yep|yeah|confirm|submit|proceed|go ahead|ok|okay|do it|save it)\b/i.test(normalized.trim());
    const isCancel = /^(no|cancel|stop|nevermind|never mind|abort|discard)\b/i.test(normalized.trim());

    // Continue active draft slot-filling if user is answering follow-up questions
    if (sessionContext.activeFlow && allIntents.length === 0 && !isGreeting && !isCancel) {
      allIntents.push(sessionContext.activeFlow);
    }

    return {
      rawText,
      normalizedText: normalized,
      clauses,
      intents: allIntents,
      primaryIntent: allIntents[0] || (isGreeting ? 'greeting' : 'unclear'),
      entities,
      isGreeting,
      isConfirm,
      isCancel,
      isMultiIntent: allIntents.length > 1,
    };
  },
};

import { serializeLostItem, serializeFoundItem } from '../routes/itemsRoutes.js';
import {
  computeItemMatch,
  fuzzyTokenOverlap,
  recomputeMatchesForLostItem,
  recomputeMatchesForFoundItem,
  tokenize,
} from './matchingService.js';
import {
  createSupportTicketRecord,
  findTicketRow,
  serializeTicket,
} from './supportService.js';
import { sanitizeTextInput } from '../middleware/rateLimit.js';

function nextCode(db, table, prefix) {
  const row = db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get();
  return `${prefix}-2026-${100 + Number(row.cnt) + 1}`;
}

export function searchLostItems(db, actor, { query = '', category = '', mine = false } = {}) {
  if (mine && !actor) {
    return { ok: false, code: 'UNAUTHORIZED', error: 'Please sign in to view your personal lost reports.' };
  }
  const rows = db.prepare('SELECT * FROM lost_items ORDER BY id DESC').all();
  const qTokens = tokenize(query);
  const filtered = rows.filter((r) => {
    if (mine && r.user_id !== actor.id) return false;
    if (category && r.category.toLowerCase() !== category.toLowerCase()) return false;
    if (!qTokens.length) return true;
    const itemTokens = tokenize(`${r.report_code} ${r.title} ${r.category} ${r.description} ${r.color} ${r.brand} ${r.location_lost}`);
    return fuzzyTokenOverlap(qTokens, itemTokens) >= 0.35;
  });

  return {
    ok: true,
    items: filtered.slice(0, 8).map((r) => serializeLostItem(r, actor)),
    totalCount: filtered.length,
  };
}

export function searchFoundItems(db, actor, { query = '', category = '', mine = false } = {}) {
  if (mine && !actor) {
    return { ok: false, code: 'UNAUTHORIZED', error: 'Please sign in to view your found-item submissions.' };
  }
  const rows = db.prepare('SELECT * FROM found_items ORDER BY id DESC').all();
  const qTokens = tokenize(query);
  const filtered = rows.filter((r) => {
    if (mine && r.user_id !== actor.id) return false;
    if (category && r.category.toLowerCase() !== category.toLowerCase()) return false;
    if (!qTokens.length) return true;
    const itemTokens = tokenize(`${r.report_code} ${r.title} ${r.category} ${r.description} ${r.color} ${r.brand} ${r.location_found} ${r.custody_location}`);
    return fuzzyTokenOverlap(qTokens, itemTokens) >= 0.35;
  });

  return {
    ok: true,
    items: filtered.slice(0, 8).map((r) => serializeFoundItem(r, actor)),
    totalCount: filtered.length,
  };
}

export function findPotentialMatches(db, actor, { reportCode = '', query = '' } = {}) {
  if (reportCode) {
    const lost = db
      .prepare('SELECT * FROM lost_items WHERE UPPER(report_code) = UPPER(?)')
      .get(reportCode);
    if (lost) {
      if (!actor) {
        return { ok: false, code: 'UNAUTHORIZED', error: 'Please sign in to view matches for a specific lost report.' };
      }
      const isStaff = ['agent', 'admin'].includes(actor.role);
      if (!isStaff && lost.user_id !== actor.id) {
        return { ok: false, code: 'FORBIDDEN', error: 'You are not authorized to access matches for another user’s report.' };
      }
      const matches = recomputeMatchesForLostItem(db, lost.id, 30);
      return {
        ok: true,
        sourceReport: serializeLostItem(lost, actor),
        matches: matches.slice(0, 5).map((m) => ({
          matchScore: m.matchScore,
          breakdown: m.breakdown,
          foundItem: serializeFoundItem(m.foundItem, actor),
        })),
      };
    }

    const found = db
      .prepare('SELECT * FROM found_items WHERE UPPER(report_code) = UPPER(?)')
      .get(reportCode);
    if (found) {
      if (!actor) {
        return { ok: false, code: 'UNAUTHORIZED', error: 'Please sign in to inspect report-specific matches.' };
      }
      const isStaff = ['agent', 'admin'].includes(actor.role);
      if (!isStaff && found.user_id !== actor.id) {
        return { ok: false, code: 'FORBIDDEN', error: 'You are not authorized to access another user’s private report matches.' };
      }
      const matches = recomputeMatchesForFoundItem(db, found.id, 30);
      return {
        ok: true,
        sourceReport: serializeFoundItem(found, actor),
        matches: matches.slice(0, 5).map((m) => ({
          matchScore: m.matchScore,
          breakdown: m.breakdown,
          lostItem: serializeLostItem(m.lostItem, actor),
        })),
      };
    }
  }

  // Ad-hoc query match against found items (public non-sensitive attributes only)
  if (query) {
    const pseudoLost = {
      title: query,
      category: '',
      description: query,
      color: '',
      brand: '',
      location_lost: query,
      date_lost: '',
    };
    const foundItems = db.prepare("SELECT * FROM found_items WHERE status IN ('available', 'matched')").all();
    const scored = foundItems
      .map((f) => {
        const { matchScore, breakdown } = computeItemMatch(pseudoLost, f);
        return { matchScore, breakdown, foundItem: serializeFoundItem(f, actor) };
      })
      .filter((m) => m.matchScore >= 20)
      .sort((a, b) => b.matchScore - a.matchScore)
      .slice(0, 5);

    return { ok: true, query, matches: scored };
  }

  // Default: if authenticated user, return top matches for their lost items
  if (actor) {
    const userLost = db.prepare('SELECT * FROM lost_items WHERE user_id = ? ORDER BY id DESC').all(actor.id);
    const allMatches = [];
    for (const l of userLost) {
      const mList = recomputeMatchesForLostItem(db, l.id, 35);
      for (const m of mList) {
        allMatches.push({
          lostCode: l.report_code,
          lostTitle: l.title,
          matchScore: m.matchScore,
          breakdown: m.breakdown,
          foundItem: serializeFoundItem(m.foundItem, actor),
        });
      }
    }
    allMatches.sort((a, b) => b.matchScore - a.matchScore);
    return { ok: true, matches: allMatches.slice(0, 5) };
  }

  return { ok: true, matches: [] };
}

export function createLostReport(db, actor, payload) {
  if (!actor) {
    return { ok: false, code: 'UNAUTHORIZED', error: 'You must be signed in to submit a lost-item report.' };
  }
  const title = sanitizeTextInput(payload.title, 140);
  const category = sanitizeTextInput(payload.category || 'Other', 60);
  const description = sanitizeTextInput(payload.description || title, 1000);
  const color = sanitizeTextInput(payload.color || '', 40);
  const brand = sanitizeTextInput(payload.brand || '', 60);
  const locationLost = sanitizeTextInput(payload.location_lost, 140);
  const dateLost = sanitizeTextInput(payload.date_lost || new Date().toISOString().slice(0, 10), 20);
  const privateDetails = sanitizeTextInput(payload.private_identifying_details || '', 500);

  if (!title || !locationLost) {
    return { ok: false, code: 'VALIDATION_ERROR', error: 'Item title and lost location are required.' };
  }

  const reportCode = nextCode(db, 'lost_items', 'LF');
  const result = db
    .prepare(
      `INSERT INTO lost_items (report_code, user_id, title, category, description, color, brand, location_lost, date_lost, private_identifying_details)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(reportCode, actor.id, title, category, description, color, brand, locationLost, dateLost, privateDetails);

  const matches = recomputeMatchesForLostItem(db, result.lastInsertRowid, 35);
  const item = db.prepare('SELECT * FROM lost_items WHERE id = ?').get(result.lastInsertRowid);
  return {
    ok: true,
    item: serializeLostItem(item, actor),
    matches: matches.slice(0, 3).map((m) => ({
      matchScore: m.matchScore,
      breakdown: m.breakdown,
      foundItem: serializeFoundItem(m.foundItem, actor),
    })),
  };
}

export function createFoundReport(db, actor, payload) {
  if (!actor) {
    return { ok: false, code: 'UNAUTHORIZED', error: 'You must be signed in to submit a found-item report.' };
  }
  const title = sanitizeTextInput(payload.title, 140);
  const category = sanitizeTextInput(payload.category || 'Other', 60);
  const description = sanitizeTextInput(payload.description || title, 1000);
  const color = sanitizeTextInput(payload.color || '', 40);
  const brand = sanitizeTextInput(payload.brand || '', 60);
  const locationFound = sanitizeTextInput(payload.location_found, 140);
  const dateFound = sanitizeTextInput(payload.date_found || new Date().toISOString().slice(0, 10), 20);
  const custodyLocation = sanitizeTextInput(payload.custody_location || 'Central Lost & Found Desk', 140);

  if (!title || !locationFound) {
    return { ok: false, code: 'VALIDATION_ERROR', error: 'Item title and found location are required.' };
  }

  const reportCode = nextCode(db, 'found_items', 'FD');
  const result = db
    .prepare(
      `INSERT INTO found_items (report_code, user_id, title, category, description, color, brand, location_found, date_found, custody_location)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(reportCode, actor.id, title, category, description, color, brand, locationFound, dateFound, custodyLocation);

  const matches = recomputeMatchesForFoundItem(db, result.lastInsertRowid, 35);
  const item = db.prepare('SELECT * FROM found_items WHERE id = ?').get(result.lastInsertRowid);
  return {
    ok: true,
    item: serializeFoundItem(item, actor),
    matchesCount: matches.length,
  };
}

export function getReportStatus(db, actor, { reportCode = '' } = {}) {
  if (!actor) {
    return { ok: false, code: 'UNAUTHORIZED', error: 'Please sign in to check private report statuses.' };
  }
  const isStaff = ['agent', 'admin'].includes(actor.role);

  if (!reportCode) {
    const lost = db.prepare('SELECT * FROM lost_items WHERE user_id = ? ORDER BY id DESC LIMIT 5').all(actor.id);
    const found = db.prepare('SELECT * FROM found_items WHERE user_id = ? ORDER BY id DESC LIMIT 5').all(actor.id);
    return {
      ok: true,
      lostReports: lost.map((r) => serializeLostItem(r, actor)),
      foundSubmissions: found.map((r) => serializeFoundItem(r, actor)),
    };
  }

  const lost = db.prepare('SELECT * FROM lost_items WHERE UPPER(report_code) = UPPER(?)').get(reportCode);
  if (lost) {
    if (!isStaff && lost.user_id !== actor.id) {
      return { ok: false, code: 'FORBIDDEN', error: 'Access denied: that lost report belongs to another user.' };
    }
    return { ok: true, reportType: 'lost', report: serializeLostItem(lost, actor) };
  }

  const found = db.prepare('SELECT * FROM found_items WHERE UPPER(report_code) = UPPER(?)').get(reportCode);
  if (found) {
    if (!isStaff && found.user_id !== actor.id) {
      return { ok: false, code: 'FORBIDDEN', error: 'Access denied: that found-item submission belongs to another user.' };
    }
    return { ok: true, reportType: 'found', report: serializeFoundItem(found, actor) };
  }

  return { ok: false, code: 'NOT_FOUND', error: `No report found with code ${reportCode}.` };
}

export function updateReportInfo(db, actor, { reportCode, updates = {} }) {
  if (!actor) {
    return { ok: false, code: 'UNAUTHORIZED', error: 'Please sign in to update a report.' };
  }
  const isStaff = ['agent', 'admin'].includes(actor.role);

  const lost = db.prepare('SELECT * FROM lost_items WHERE UPPER(report_code) = UPPER(?)').get(reportCode);
  if (lost) {
    if (!isStaff && lost.user_id !== actor.id) {
      return { ok: false, code: 'FORBIDDEN', error: 'Access denied: you can only update your own reports.' };
    }

    const nextDesc = updates.description ? sanitizeTextInput(updates.description, 1000) : lost.description;
    const nextLoc = updates.location_lost ? sanitizeTextInput(updates.location_lost, 140) : lost.location_lost;
    const nextColor = updates.color ? sanitizeTextInput(updates.color, 40) : lost.color;
    const nextStatus = updates.status && ['open', 'closed'].includes(updates.status) ? updates.status : lost.status;

    db.prepare(
      `UPDATE lost_items SET description = ?, location_lost = ?, color = ?, status = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(nextDesc, nextLoc, nextColor, nextStatus, lost.id);

    recomputeMatchesForLostItem(db, lost.id, 35);
    const updated = db.prepare('SELECT * FROM lost_items WHERE id = ?').get(lost.id);
    return { ok: true, reportType: 'lost', report: serializeLostItem(updated, actor) };
  }

  const found = db.prepare('SELECT * FROM found_items WHERE UPPER(report_code) = UPPER(?)').get(reportCode);
  if (found) {
    if (!isStaff && found.user_id !== actor.id) {
      return { ok: false, code: 'FORBIDDEN', error: 'Access denied: you can only update your own submissions.' };
    }

    const nextDesc = updates.description ? sanitizeTextInput(updates.description, 1000) : found.description;
    const nextLoc = updates.location_found ? sanitizeTextInput(updates.location_found, 140) : found.location_found;
    const nextCustody = updates.custody_location ? sanitizeTextInput(updates.custody_location, 140) : found.custody_location;
    const nextStatus = updates.status && ['available', 'closed'].includes(updates.status) ? updates.status : found.status;

    db.prepare(
      `UPDATE found_items SET description = ?, location_found = ?, custody_location = ?, status = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(nextDesc, nextLoc, nextCustody, nextStatus, found.id);

    recomputeMatchesForFoundItem(db, found.id, 35);
    const updated = db.prepare('SELECT * FROM found_items WHERE id = ?').get(found.id);
    return { ok: true, reportType: 'found', report: serializeFoundItem(updated, actor) };
  }

  return { ok: false, code: 'NOT_FOUND', error: `Report ${reportCode} was not found.` };
}

export function getVerificationStatus(db, actor, { code = '' } = {}) {
  if (!actor) {
    return { ok: false, code: 'UNAUTHORIZED', error: 'Please sign in to check ownership verification status.' };
  }
  const isStaff = ['agent', 'admin'].includes(actor.role);

  let sql = `
    SELECT c.*, l.report_code AS lost_code, f.report_code AS found_code, f.title AS found_title, f.custody_location
    FROM ownership_claims c
    LEFT JOIN lost_items l ON l.id = c.lost_item_id
    JOIN found_items f ON f.id = c.found_item_id
    WHERE 1=1
  `;
  const params = [];
  if (code) {
    sql += ' AND (UPPER(c.claim_code) = UPPER(?) OR UPPER(l.report_code) = UPPER(?) OR UPPER(f.report_code) = UPPER(?))';
    params.push(code, code, code);
  } else if (!isStaff) {
    sql += ' AND c.user_id = ?';
    params.push(actor.id);
  }
  sql += ' ORDER BY c.id DESC';

  const rows = db.prepare(sql).all(...params);
  if (code && rows.length === 0) {
    return { ok: false, code: 'NOT_FOUND', error: `No verification claim found for ${code}.` };
  }
  if (code && !isStaff && rows.every((r) => r.user_id !== actor.id)) {
    return { ok: false, code: 'FORBIDDEN', error: 'Access denied: you cannot view another user’s verification status.' };
  }

  const visible = isStaff ? rows : rows.filter((r) => r.user_id === actor.id);
  return {
    ok: true,
    claims: visible.map((c) => ({
      claim_code: c.claim_code,
      lost_code: c.lost_code,
      found_code: c.found_code,
      found_title: c.found_title,
      verification_status: c.verification_status,
      recovery_status: c.recovery_status,
      custody_location: c.custody_location,
      updated_at: c.updated_at,
      // Explicitly NEVER include private_verification_answer or reviewer_notes!
    })),
  };
}

export function getRecoveryStatus(db, actor, { code = '' } = {}) {
  if (!actor) {
    return { ok: false, code: 'UNAUTHORIZED', error: 'Please sign in to check item recovery details.' };
  }
  const isStaff = ['agent', 'admin'].includes(actor.role);

  let sql = `
    SELECT c.*, l.report_code AS lost_code, f.report_code AS found_code, f.title AS found_title, f.custody_location
    FROM ownership_claims c
    LEFT JOIN lost_items l ON l.id = c.lost_item_id
    JOIN found_items f ON f.id = c.found_item_id
    WHERE 1=1
  `;
  const params = [];
  if (code) {
    sql += ' AND (UPPER(c.claim_code) = UPPER(?) OR UPPER(l.report_code) = UPPER(?) OR UPPER(f.report_code) = UPPER(?))';
    params.push(code, code, code);
  } else if (!isStaff) {
    sql += ' AND c.user_id = ?';
    params.push(actor.id);
  }
  sql += ' ORDER BY c.id DESC';

  const rows = db.prepare(sql).all(...params);
  if (code && rows.length === 0) {
    return { ok: false, code: 'NOT_FOUND', error: `No recovery record found for ${code}.` };
  }
  if (code && !isStaff && rows.every((r) => r.user_id !== actor.id)) {
    return { ok: false, code: 'FORBIDDEN', error: 'Access denied: you cannot view another user’s recovery status.' };
  }

  const visible = isStaff ? rows : rows.filter((r) => r.user_id === actor.id);
  return {
    ok: true,
    recoveries: visible.map((c) => ({
      claim_code: c.claim_code,
      lost_code: c.lost_code,
      found_code: c.found_code,
      found_title: c.found_title,
      verification_status: c.verification_status,
      recovery_status: c.recovery_status,
      pickup_location: c.pickup_location || c.custody_location,
      scheduled_date: c.scheduled_date || 'Walk-in during desk hours (Mon–Sat 8 AM – 8 PM)',
      pickup_code: c.verification_status === 'verified' ? c.pickup_code : 'Pending verification',
    })),
  };
}

export function createSupportTicket(db, actor, payload) {
  if (!actor) {
    return { ok: false, code: 'UNAUTHORIZED', error: 'Please sign in to create a customer support ticket.' };
  }
  try {
    const ticket = createSupportTicketRecord(db, actor, payload);
    return { ok: true, ticket };
  } catch (err) {
    return { ok: false, code: 'VALIDATION_ERROR', error: err.message };
  }
}

export function getSupportTicketStatus(db, actor, { ticketId = '' } = {}) {
  if (!actor) {
    return { ok: false, code: 'UNAUTHORIZED', error: 'Please sign in to check support ticket status.' };
  }
  const isStaff = ['agent', 'admin'].includes(actor.role);

  if (!ticketId) {
    const rows = db
      .prepare(
        `SELECT t.*, u.name AS customer_name, u.email AS customer_email, a.name AS assigned_agent_name
         FROM support_tickets t
         JOIN users u ON u.id = t.user_id
         LEFT JOIN users a ON a.id = t.assigned_support_agent
         WHERE t.user_id = ?
         ORDER BY t.id DESC LIMIT 5`
      )
      .all(actor.id);
    return { ok: true, tickets: rows.map((r) => serializeTicket(r, actor)) };
  }

  const row = findTicketRow(db, ticketId);
  if (!row) {
    return { ok: false, code: 'NOT_FOUND', error: `Support ticket ${ticketId} was not found.` };
  }
  if (!isStaff && row.user_id !== actor.id) {
    return { ok: false, code: 'FORBIDDEN', error: 'Access denied: that support ticket belongs to another user.' };
  }
  return { ok: true, ticket: serializeTicket(row, actor) };
}

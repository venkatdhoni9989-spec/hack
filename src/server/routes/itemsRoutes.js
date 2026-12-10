import crypto from 'node:crypto';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { sanitizeTextInput } from '../middleware/rateLimit.js';
import { recomputeMatchesForLostItem, recomputeMatchesForFoundItem } from '../services/matchingService.js';

export function serializeLostItem(row, viewer) {
  const isOwnerOrStaff = viewer && (viewer.id === row.user_id || ['agent', 'admin'].includes(viewer.role));
  return {
    id: row.id,
    report_code: row.report_code,
    user_id: isOwnerOrStaff ? row.user_id : undefined,
    title: row.title,
    category: row.category,
    description: row.description,
    color: row.color,
    brand: row.brand,
    location_lost: row.location_lost,
    date_lost: row.date_lost,
    status: row.status,
    private_identifying_details: isOwnerOrStaff ? row.private_identifying_details : undefined,
    is_owner: viewer ? viewer.id === row.user_id : false,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function serializeFoundItem(row, viewer) {
  const isStaff = viewer && ['agent', 'admin'].includes(viewer.role);
  return {
    id: row.id,
    report_code: row.report_code,
    user_id: isStaff || (viewer && viewer.id === row.user_id) ? row.user_id : undefined,
    title: row.title,
    category: row.category,
    description: row.description,
    color: row.color,
    brand: row.brand,
    location_found: row.location_found,
    date_found: row.date_found,
    custody_location: row.custody_location,
    status: row.status,
    // NEVER expose private_verification_answer to regular users or public search!
    private_verification_question: isStaff ? row.private_verification_question : undefined,
    has_verification_question: Boolean(row.private_verification_question),
    is_owner: viewer ? viewer.id === row.user_id : false,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function nextCode(db, table, prefix) {
  const row = db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get();
  const num = 100 + Number(row.cnt) + 1;
  return `${prefix}-2026-${num}`;
}

export function registerItemsRoutes(app, db) {
  // Public/authenticated catalog search for lost items (sanitized)
  app.get('/api/lost-items', (req, res) => {
    const q = sanitizeTextInput(req.query.q || '', 120).toLowerCase();
    const category = sanitizeTextInput(req.query.category || '', 60);
    const mine = req.query.mine === 'true';

    if (mine && !req.user) {
      return res.status(401).json({ error: 'Authentication required to filter your own reports.' });
    }

    let sql = 'SELECT * FROM lost_items WHERE 1=1';
    const params = [];
    if (mine) {
      sql += ' AND user_id = ?';
      params.push(req.user.id);
    }
    if (category) {
      sql += ' AND LOWER(category) = LOWER(?)';
      params.push(category);
    }
    if (q) {
      sql += ' AND (LOWER(title) LIKE ? OR LOWER(description) LIKE ? OR LOWER(location_lost) LIKE ? OR LOWER(report_code) LIKE ? OR LOWER(brand) LIKE ? OR LOWER(color) LIKE ?)';
      const like = `%${q}%`;
      params.push(like, like, like, like, like, like);
    }
    sql += ' ORDER BY id DESC';

    const rows = db.prepare(sql).all(...params);
    res.json({ items: rows.map((r) => serializeLostItem(r, req.user)) });
  });

  app.post('/api/lost-items', requireAuth, (req, res) => {
    const title = sanitizeTextInput(req.body?.title, 140);
    const category = sanitizeTextInput(req.body?.category || 'Other', 60);
    const description = sanitizeTextInput(req.body?.description, 1000);
    const color = sanitizeTextInput(req.body?.color || '', 40);
    const brand = sanitizeTextInput(req.body?.brand || '', 60);
    const locationLost = sanitizeTextInput(req.body?.location_lost, 140);
    const dateLost = sanitizeTextInput(req.body?.date_lost || new Date().toISOString().slice(0, 10), 20);
    const privateDetails = sanitizeTextInput(req.body?.private_identifying_details || '', 500);

    if (!title || !description || !locationLost) {
      return res.status(400).json({ error: 'Title, description, and location_lost are required.' });
    }

    const reportCode = nextCode(db, 'lost_items', 'LF');
    const result = db
      .prepare(
        `INSERT INTO lost_items (report_code, user_id, title, category, description, color, brand, location_lost, date_lost, private_identifying_details)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(reportCode, req.user.id, title, category, description, color, brand, locationLost, dateLost, privateDetails);

    const matches = recomputeMatchesForLostItem(db, result.lastInsertRowid, 35);
    const item = db.prepare('SELECT * FROM lost_items WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json({
      item: serializeLostItem(item, req.user),
      matchesFound: matches.length,
    });
  });

  app.patch('/api/lost-items/:id', requireAuth, (req, res) => {
    const idOrCode = req.params.id;
    const existing = db
      .prepare('SELECT * FROM lost_items WHERE id = ? OR UPPER(report_code) = UPPER(?)')
      .get(Number(idOrCode) || -1, idOrCode);
    if (!existing) {
      return res.status(404).json({ error: 'Lost report not found.' });
    }
    if (existing.user_id !== req.user.id && !['agent', 'admin'].includes(req.user.role)) {
      return res.status(403).json({ error: 'Forbidden: you can only update your own lost report.' });
    }

    const title = req.body?.title !== undefined ? sanitizeTextInput(req.body.title, 140) : existing.title;
    const category = req.body?.category !== undefined ? sanitizeTextInput(req.body.category, 60) : existing.category;
    const description = req.body?.description !== undefined ? sanitizeTextInput(req.body.description, 1000) : existing.description;
    const color = req.body?.color !== undefined ? sanitizeTextInput(req.body.color, 40) : existing.color;
    const brand = req.body?.brand !== undefined ? sanitizeTextInput(req.body.brand, 60) : existing.brand;
    const locationLost = req.body?.location_lost !== undefined ? sanitizeTextInput(req.body.location_lost, 140) : existing.location_lost;
    const dateLost = req.body?.date_lost !== undefined ? sanitizeTextInput(req.body.date_lost, 20) : existing.date_lost;
    const status = req.body?.status !== undefined ? sanitizeTextInput(req.body.status, 30) : existing.status;

    const allowedStatuses = ['open', 'matched', 'verification_pending', 'recovered', 'closed'];
    if (!allowedStatuses.includes(status)) {
      return res.status(400).json({ error: 'Invalid status value.' });
    }

    db.prepare(
      `UPDATE lost_items
       SET title = ?, category = ?, description = ?, color = ?, brand = ?, location_lost = ?, date_lost = ?, status = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(title, category, description, color, brand, locationLost, dateLost, status, existing.id);

    recomputeMatchesForLostItem(db, existing.id, 35);
    const updated = db.prepare('SELECT * FROM lost_items WHERE id = ?').get(existing.id);
    res.json({ item: serializeLostItem(updated, req.user) });
  });

  // Found Items
  app.get('/api/found-items', (req, res) => {
    const q = sanitizeTextInput(req.query.q || '', 120).toLowerCase();
    const category = sanitizeTextInput(req.query.category || '', 60);
    const mine = req.query.mine === 'true';

    if (mine && !req.user) {
      return res.status(401).json({ error: 'Authentication required to filter your own submissions.' });
    }

    let sql = 'SELECT * FROM found_items WHERE 1=1';
    const params = [];
    if (mine) {
      sql += ' AND user_id = ?';
      params.push(req.user.id);
    }
    if (category) {
      sql += ' AND LOWER(category) = LOWER(?)';
      params.push(category);
    }
    if (q) {
      sql += ' AND (LOWER(title) LIKE ? OR LOWER(description) LIKE ? OR LOWER(location_found) LIKE ? OR LOWER(report_code) LIKE ? OR LOWER(brand) LIKE ? OR LOWER(color) LIKE ?)';
      const like = `%${q}%`;
      params.push(like, like, like, like, like, like);
    }
    sql += ' ORDER BY id DESC';

    const rows = db.prepare(sql).all(...params);
    res.json({ items: rows.map((r) => serializeFoundItem(r, req.user)) });
  });

  app.post('/api/found-items', requireAuth, (req, res) => {
    const title = sanitizeTextInput(req.body?.title, 140);
    const category = sanitizeTextInput(req.body?.category || 'Other', 60);
    const description = sanitizeTextInput(req.body?.description, 1000);
    const color = sanitizeTextInput(req.body?.color || '', 40);
    const brand = sanitizeTextInput(req.body?.brand || '', 60);
    const locationFound = sanitizeTextInput(req.body?.location_found, 140);
    const dateFound = sanitizeTextInput(req.body?.date_found || new Date().toISOString().slice(0, 10), 20);
    const custodyLocation = sanitizeTextInput(req.body?.custody_location || 'Central Lost & Found Desk', 140);
    const question = sanitizeTextInput(req.body?.private_verification_question || '', 300);
    const answer = sanitizeTextInput(req.body?.private_verification_answer || '', 300);

    if (!title || !description || !locationFound) {
      return res.status(400).json({ error: 'Title, description, and location_found are required.' });
    }

    const reportCode = nextCode(db, 'found_items', 'FD');
    const result = db
      .prepare(
        `INSERT INTO found_items (report_code, user_id, title, category, description, color, brand, location_found, date_found, custody_location, private_verification_question, private_verification_answer)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(reportCode, req.user.id, title, category, description, color, brand, locationFound, dateFound, custodyLocation, question, answer);

    const matches = recomputeMatchesForFoundItem(db, result.lastInsertRowid, 35);
    const item = db.prepare('SELECT * FROM found_items WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json({
      item: serializeFoundItem(item, req.user),
      matchesFound: matches.length,
    });
  });

  // AI Matches
  app.get('/api/matches', requireAuth, (req, res) => {
    const isStaff = ['agent', 'admin'].includes(req.user.role);
    const lostCode = sanitizeTextInput(req.query.report_code || '', 40);

    let sql = `
      SELECT m.*,
        l.report_code AS lost_code, l.title AS lost_title, l.category AS lost_category, l.location_lost, l.date_lost, l.user_id AS lost_user_id,
        f.report_code AS found_code, f.title AS found_title, f.category AS found_category, f.location_found, f.date_found, f.custody_location, f.color AS found_color, f.brand AS found_brand, f.description AS found_description
      FROM item_matches m
      JOIN lost_items l ON l.id = m.lost_item_id
      JOIN found_items f ON f.id = m.found_item_id
      WHERE 1=1
    `;
    const params = [];
    if (!isStaff) {
      sql += ' AND l.user_id = ?';
      params.push(req.user.id);
    }
    if (lostCode) {
      sql += ' AND UPPER(l.report_code) = UPPER(?)';
      params.push(lostCode);
    }
    sql += ' ORDER BY m.match_score DESC';

    const rows = db.prepare(sql).all(...params).map((r) => ({
      id: r.id,
      match_score: r.match_score,
      score_breakdown: JSON.parse(r.score_breakdown || '{}'),
      status: r.status,
      lost_item: {
        id: r.lost_item_id,
        report_code: r.lost_code,
        title: r.lost_title,
        category: r.lost_category,
        location_lost: r.location_lost,
        date_lost: r.date_lost,
      },
      found_item: {
        id: r.found_item_id,
        report_code: r.found_code,
        title: r.found_title,
        category: r.found_category,
        location_found: r.location_found,
        date_found: r.date_found,
        custody_location: r.custody_location,
        color: r.found_color,
        brand: r.found_brand,
        description: r.found_description,
      },
      created_at: r.created_at,
    }));

    res.json({ matches: rows });
  });

  // Ownership Claims & Verification / Recovery
  app.get('/api/claims', requireAuth, (req, res) => {
    const isStaff = ['agent', 'admin'].includes(req.user.role);
    let sql = `
      SELECT c.*,
        l.report_code AS lost_code, l.title AS lost_title,
        f.report_code AS found_code, f.title AS found_title, f.custody_location,
        u.name AS claimant_name
      FROM ownership_claims c
      LEFT JOIN lost_items l ON l.id = c.lost_item_id
      JOIN found_items f ON f.id = c.found_item_id
      JOIN users u ON u.id = c.user_id
    `;
    const params = [];
    if (!isStaff) {
      sql += ' WHERE c.user_id = ?';
      params.push(req.user.id);
    }
    sql += ' ORDER BY c.id DESC';
    const claims = db.prepare(sql).all(...params).map((c) => ({
      id: c.id,
      claim_code: c.claim_code,
      user_id: c.user_id,
      claimant_name: isStaff || c.user_id === req.user.id ? c.claimant_name : undefined,
      lost_code: c.lost_code,
      lost_title: c.lost_title,
      found_code: c.found_code,
      found_title: c.found_title,
      custody_location: c.custody_location,
      verification_status: c.verification_status,
      recovery_status: c.recovery_status,
      pickup_code: c.verification_status === 'verified' ? c.pickup_code : '',
      pickup_location: c.pickup_location || c.custody_location,
      scheduled_date: c.scheduled_date,
      submitted_proof: c.submitted_proof,
      reviewer_notes: isStaff ? c.reviewer_notes : undefined,
      created_at: c.created_at,
      updated_at: c.updated_at,
    }));
    res.json({ claims });
  });

  app.post('/api/claims', requireAuth, (req, res) => {
    const foundCode = sanitizeTextInput(req.body?.found_code || '', 40);
    const lostCode = sanitizeTextInput(req.body?.lost_code || '', 40);
    const submittedProof = sanitizeTextInput(req.body?.submitted_proof || '', 1000);

    if (!foundCode || !submittedProof) {
      return res.status(400).json({ error: 'found_code and submitted_proof are required.' });
    }

    const foundItem = db
      .prepare('SELECT * FROM found_items WHERE UPPER(report_code) = UPPER(?) OR id = ?')
      .get(foundCode, Number(foundCode) || -1);
    if (!foundItem) {
      return res.status(404).json({ error: 'Found item not found.' });
    }

    let lostItemId = null;
    if (lostCode) {
      const lost = db
        .prepare('SELECT * FROM lost_items WHERE UPPER(report_code) = UPPER(?) AND user_id = ?')
        .get(lostCode, req.user.id);
      if (lost) lostItemId = lost.id;
    }

    const count = db.prepare('SELECT COUNT(*) AS cnt FROM ownership_claims').get().cnt;
    const claimCode = `CLM-${301 + Number(count)}`;
    const result = db
      .prepare(
        `INSERT INTO ownership_claims (claim_code, user_id, lost_item_id, found_item_id, verification_status, recovery_status, pickup_location, submitted_proof)
         VALUES (?, ?, ?, ?, 'under_review', 'not_started', ?, ?)`
      )
      .run(claimCode, req.user.id, lostItemId, foundItem.id, foundItem.custody_location, submittedProof);

    const claim = db.prepare('SELECT * FROM ownership_claims WHERE id = ?').get(result.lastInsertRowid);
    res.status(201).json({ claim });
  });

  // Staff-only verification review (chatbot NEVER calls this!)
  app.patch('/api/claims/:id/review', requireRole('agent', 'admin'), (req, res) => {
    const idOrCode = req.params.id;
    const claim = db
      .prepare('SELECT * FROM ownership_claims WHERE id = ? OR UPPER(claim_code) = UPPER(?)')
      .get(Number(idOrCode) || -1, idOrCode);
    if (!claim) return res.status(404).json({ error: 'Claim not found.' });

    const verificationStatus = sanitizeTextInput(req.body?.verification_status || claim.verification_status, 30);
    const recoveryStatus = sanitizeTextInput(req.body?.recovery_status || claim.recovery_status, 30);
    const reviewerNotes = sanitizeTextInput(req.body?.reviewer_notes ?? claim.reviewer_notes, 500);
    let pickupCode = claim.pickup_code;
    if (verificationStatus === 'verified' && !pickupCode) {
      pickupCode = `PKP-${crypto.randomInt(1000, 9999)}`;
    }

    db.prepare(
      `UPDATE ownership_claims
       SET verification_status = ?, recovery_status = ?, pickup_code = ?, reviewer_notes = ?, reviewed_by = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      verificationStatus,
      verificationStatus === 'verified' && recoveryStatus === 'not_started' ? 'ready_for_pickup' : recoveryStatus,
      pickupCode,
      reviewerNotes,
      req.user.id,
      claim.id
    );

    const updated = db.prepare('SELECT * FROM ownership_claims WHERE id = ?').get(claim.id);
    res.json({ claim: updated });
  });

  // Platform public overview stats
  app.get('/api/stats/overview', (_req, res) => {
    const lostCount = db.prepare('SELECT COUNT(*) AS cnt FROM lost_items').get().cnt;
    const foundCount = db.prepare('SELECT COUNT(*) AS cnt FROM found_items').get().cnt;
    const matchesCount = db.prepare('SELECT COUNT(*) AS cnt FROM item_matches').get().cnt;
    const recoveredCount = db
      .prepare("SELECT COUNT(*) AS cnt FROM ownership_claims WHERE verification_status = 'verified'")
      .get().cnt;
    res.json({
      lostCount,
      foundCount,
      matchesCount,
      recoveredCount,
    });
  });
}

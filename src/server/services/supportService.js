import crypto from 'node:crypto';
import { sanitizeTextInput } from '../middleware/rateLimit.js';

export const TICKET_STATUSES = ['Open', 'In Progress', 'Waiting for User', 'Resolved', 'Closed'];
export const TICKET_PRIORITIES = ['low', 'medium', 'high', 'urgent'];
export const ISSUE_CATEGORIES = [
  'lost_report',
  'found_report',
  'matching',
  'verification',
  'recovery',
  'complaint',
  'technical',
  'account',
  'other',
];

function computeMinutesDiff(startIso, endIso) {
  if (!startIso || !endIso) return null;
  const startMs = Date.parse(startIso.includes('T') ? startIso : `${startIso.replace(' ', 'T')}Z`);
  const endMs = Date.parse(endIso.includes('T') ? endIso : `${endIso.replace(' ', 'T')}Z`);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return null;
  return Math.max(0, Math.round(((endMs - startMs) / 60000) * 10) / 10);
}

export function serializeTicket(row, viewer) {
  const isStaff = viewer && ['agent', 'admin'].includes(viewer.role);
  return {
    id: row.id,
    ticket_id: row.ticket_id,
    user_id: row.user_id,
    customer_name: row.customer_name || undefined,
    customer_email: isStaff ? row.customer_email : undefined,
    subject: row.subject,
    issue_category: row.issue_category,
    description: row.description,
    priority: row.priority,
    assigned_support_agent: row.assigned_support_agent,
    assigned_agent_name: row.assigned_agent_name || null,
    ticket_status: row.ticket_status,
    conversation_history: JSON.parse(row.conversation_history || '[]'),
    internal_notes: isStaff ? JSON.parse(row.internal_notes || '[]') : undefined,
    escalated_from_chat: Boolean(row.escalated_from_chat),
    chat_session_id: row.chat_session_id || undefined,
    first_response_at: row.first_response_at,
    resolved_at: row.resolved_at,
    response_time_minutes: row.response_time_minutes,
    resolution_time_minutes: row.resolution_time_minutes,
    csat_rating: row.csat_rating,
    csat_feedback: row.csat_feedback,
    csat_comments: row.csat_comments,
    csat_submitted_at: row.csat_submitted_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function findTicketRow(db, idOrCode) {
  return db
    .prepare(
      `SELECT t.*, u.name AS customer_name, u.email AS customer_email, a.name AS assigned_agent_name
       FROM support_tickets t
       JOIN users u ON u.id = t.user_id
       LEFT JOIN users a ON a.id = t.assigned_support_agent
       WHERE t.id = ? OR UPPER(t.ticket_id) = UPPER(?)`
    )
    .get(Number(idOrCode) || -1, String(idOrCode));
}

export function createSupportTicketRecord(db, actor, data) {
  const subject = sanitizeTextInput(data.subject, 180);
  const description = sanitizeTextInput(data.description, 2000);
  const rawCategory = sanitizeTextInput(data.issue_category || 'other', 40).toLowerCase();
  const issueCategory = ISSUE_CATEGORIES.includes(rawCategory) ? rawCategory : 'other';
  const rawPriority = sanitizeTextInput(data.priority || 'medium', 20).toLowerCase();
  const priority = TICKET_PRIORITIES.includes(rawPriority) ? rawPriority : 'medium';
  const escalatedFromChat = data.escalated_from_chat ? 1 : 0;
  const chatSessionId = sanitizeTextInput(data.chat_session_id || '', 80);

  if (!subject || !description) {
    const err = new Error('Subject and description are required to create a support ticket.');
    err.status = 400;
    throw err;
  }

  const count = db.prepare('SELECT COUNT(*) AS cnt FROM support_tickets').get().cnt;
  const ticketCode = `TKT-${1001 + Number(count)}`;
  const nowIso = new Date().toISOString();

  const initialHistory = Array.isArray(data.initial_history) && data.initial_history.length > 0
    ? data.initial_history
    : [
        {
          id: `msg-${crypto.randomUUID().slice(0, 8)}`,
          senderId: actor.id,
          senderName: actor.name,
          senderRole: actor.role,
          message: description,
          timestamp: nowIso,
        },
      ];

  // Auto-assign urgent or escalated tickets if an agent exists? Keep unassigned by default or auto-route if requested.
  const result = db
    .prepare(
      `INSERT INTO support_tickets (
        ticket_id, user_id, subject, issue_category, description, priority,
        ticket_status, conversation_history, internal_notes, escalated_from_chat, chat_session_id,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'Open', ?, '[]', ?, ?, ?, ?)`
    )
    .run(
      ticketCode,
      actor.id,
      subject,
      issueCategory,
      description,
      priority,
      JSON.stringify(initialHistory),
      escalatedFromChat,
      chatSessionId,
      nowIso,
      nowIso
    );

  const row = findTicketRow(db, result.lastInsertRowid);
  return serializeTicket(row, actor);
}

export function listSupportTickets(db, viewer, filters = {}) {
  const isStaff = ['agent', 'admin'].includes(viewer.role);
  let sql = `
    SELECT t.*, u.name AS customer_name, u.email AS customer_email, a.name AS assigned_agent_name
    FROM support_tickets t
    JOIN users u ON u.id = t.user_id
    LEFT JOIN users a ON a.id = t.assigned_support_agent
    WHERE 1=1
  `;
  const params = [];
  if (!isStaff) {
    sql += ' AND t.user_id = ?';
    params.push(viewer.id);
  }
  if (filters.status && TICKET_STATUSES.includes(filters.status)) {
    sql += ' AND t.ticket_status = ?';
    params.push(filters.status);
  }
  if (filters.priority && TICKET_PRIORITIES.includes(filters.priority)) {
    sql += ' AND t.priority = ?';
    params.push(filters.priority);
  }
  if (filters.category) {
    sql += ' AND t.issue_category = ?';
    params.push(filters.category);
  }
  sql += ' ORDER BY t.id DESC';

  return db.prepare(sql).all(...params).map((r) => serializeTicket(r, viewer));
}

export function updateSupportTicketRecord(db, viewer, idOrCode, updates = {}) {
  const row = findTicketRow(db, idOrCode);
  if (!row) {
    const err = new Error('Support ticket not found.');
    err.status = 404;
    throw err;
  }

  const isStaff = ['agent', 'admin'].includes(viewer.role);
  const isOwner = row.user_id === viewer.id;
  if (!isStaff && !isOwner) {
    const err = new Error('Forbidden: you do not have access to this support ticket.');
    err.status = 403;
    throw err;
  }

  const nowIso = new Date().toISOString();
  let ticketStatus = row.ticket_status;
  let priority = row.priority;
  let assignedAgent = row.assigned_support_agent;
  let internalNotes = JSON.parse(row.internal_notes || '[]');
  let resolvedAt = row.resolved_at;
  let resolutionTimeMinutes = row.resolution_time_minutes;

  if (updates.ticket_status !== undefined) {
    if (!TICKET_STATUSES.includes(updates.ticket_status)) {
      const err = new Error(`Invalid ticket_status. Must be one of: ${TICKET_STATUSES.join(', ')}`);
      err.status = 400;
      throw err;
    }
    if (!isStaff && !['Closed'].includes(updates.ticket_status)) {
      const err = new Error('Only support agents or administrators can change ticket workflow status.');
      err.status = 403;
      throw err;
    }
    ticketStatus = updates.ticket_status;
    if ((ticketStatus === 'Resolved' || ticketStatus === 'Closed') && !resolvedAt) {
      resolvedAt = nowIso;
      resolutionTimeMinutes = computeMinutesDiff(row.created_at, nowIso);
    }
  }

  if (updates.priority !== undefined) {
    if (!isStaff) {
      const err = new Error('Only support agents or administrators can change ticket priority.');
      err.status = 403;
      throw err;
    }
    if (!TICKET_PRIORITIES.includes(updates.priority)) {
      const err = new Error('Invalid priority.');
      err.status = 400;
      throw err;
    }
    priority = updates.priority;
  }

  if (updates.assigned_support_agent !== undefined) {
    if (!isStaff) {
      const err = new Error('Only support agents or administrators can assign tickets.');
      err.status = 403;
      throw err;
    }
    assignedAgent = updates.assigned_support_agent ? Number(updates.assigned_support_agent) : null;
    if (assignedAgent) {
      const agentUser = db
        .prepare("SELECT id FROM users WHERE id = ? AND role IN ('agent', 'admin')")
        .get(assignedAgent);
      if (!agentUser) {
        const err = new Error('Assigned support agent must be a valid agent or admin user.');
        err.status = 400;
        throw err;
      }
    }
  }

  if (updates.internal_note) {
    if (!isStaff) {
      const err = new Error('Only support staff can add internal notes.');
      err.status = 403;
      throw err;
    }
    internalNotes.push({
      id: `note-${crypto.randomUUID().slice(0, 8)}`,
      authorId: viewer.id,
      authorName: viewer.name,
      note: sanitizeTextInput(updates.internal_note, 1000),
      timestamp: nowIso,
    });
  }

  db.prepare(
    `UPDATE support_tickets
     SET ticket_status = ?, priority = ?, assigned_support_agent = ?, internal_notes = ?,
         resolved_at = ?, resolution_time_minutes = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    ticketStatus,
    priority,
    assignedAgent,
    JSON.stringify(internalNotes),
    resolvedAt,
    resolutionTimeMinutes,
    nowIso,
    row.id
  );

  return serializeTicket(findTicketRow(db, row.id), viewer);
}

export function addTicketMessage(db, viewer, idOrCode, messageText, options = {}) {
  const row = findTicketRow(db, idOrCode);
  if (!row) {
    const err = new Error('Support ticket not found.');
    err.status = 404;
    throw err;
  }
  const isStaff = ['agent', 'admin'].includes(viewer.role);
  if (!isStaff && row.user_id !== viewer.id) {
    const err = new Error('Forbidden: you cannot post messages to another user’s ticket.');
    err.status = 403;
    throw err;
  }

  const cleanMessage = sanitizeTextInput(messageText, 2000);
  if (!cleanMessage) {
    const err = new Error('Message content cannot be empty.');
    err.status = 400;
    throw err;
  }

  const nowIso = new Date().toISOString();
  const history = JSON.parse(row.conversation_history || '[]');
  history.push({
    id: `msg-${crypto.randomUUID().slice(0, 8)}`,
    senderId: viewer.id,
    senderName: viewer.name,
    senderRole: viewer.role,
    message: cleanMessage,
    timestamp: nowIso,
  });

  let firstResponseAt = row.first_response_at;
  let responseTimeMinutes = row.response_time_minutes;
  let nextStatus = row.ticket_status;
  let assignedAgent = row.assigned_support_agent;

  if (isStaff) {
    if (!firstResponseAt) {
      firstResponseAt = nowIso;
      responseTimeMinutes = computeMinutesDiff(row.created_at, nowIso);
    }
    if (!assignedAgent) assignedAgent = viewer.id;
    if (options.next_status && TICKET_STATUSES.includes(options.next_status)) {
      nextStatus = options.next_status;
    } else if (nextStatus === 'Open') {
      nextStatus = 'Waiting for User';
    }
  } else if (nextStatus === 'Waiting for User') {
    nextStatus = 'In Progress';
  }

  let resolvedAt = row.resolved_at;
  let resolutionTimeMinutes = row.resolution_time_minutes;
  if ((nextStatus === 'Resolved' || nextStatus === 'Closed') && !resolvedAt) {
    resolvedAt = nowIso;
    resolutionTimeMinutes = computeMinutesDiff(row.created_at, nowIso);
  }

  db.prepare(
    `UPDATE support_tickets
     SET conversation_history = ?, first_response_at = ?, response_time_minutes = ?,
         ticket_status = ?, assigned_support_agent = ?, resolved_at = ?, resolution_time_minutes = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    JSON.stringify(history),
    firstResponseAt,
    responseTimeMinutes,
    nextStatus,
    assignedAgent,
    resolvedAt,
    resolutionTimeMinutes,
    nowIso,
    row.id
  );

  return serializeTicket(findTicketRow(db, row.id), viewer);
}

export function submitTicketCsat(db, viewer, idOrCode, { rating, feedback = '', comments = '' }) {
  const row = findTicketRow(db, idOrCode);
  if (!row) {
    const err = new Error('Support ticket not found.');
    err.status = 404;
    throw err;
  }
  if (row.user_id !== viewer.id && viewer.role !== 'admin') {
    const err = new Error('Forbidden: only the ticket owner can submit satisfaction feedback.');
    err.status = 403;
    throw err;
  }
  if (!['Resolved', 'Closed'].includes(row.ticket_status)) {
    const err = new Error('Satisfaction rating can only be submitted after the ticket is Resolved or Closed.');
    err.status = 400;
    throw err;
  }

  const numRating = Number(rating);
  if (!Number.isInteger(numRating) || numRating < 1 || numRating > 5) {
    const err = new Error('Rating must be an integer between 1 and 5.');
    err.status = 400;
    throw err;
  }

  const nowIso = new Date().toISOString();
  db.prepare(
    `UPDATE support_tickets
     SET csat_rating = ?, csat_feedback = ?, csat_comments = ?, csat_submitted_at = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    numRating,
    sanitizeTextInput(feedback, 300),
    sanitizeTextInput(comments, 1000),
    nowIso,
    nowIso,
    row.id
  );

  return serializeTicket(findTicketRow(db, row.id), viewer);
}

export function getSupportAnalytics(db) {
  const totalTickets = db.prepare('SELECT COUNT(*) AS cnt FROM support_tickets').get().cnt;
  const escalatedCount = db.prepare('SELECT COUNT(*) AS cnt FROM support_tickets WHERE escalated_from_chat = 1').get().cnt;
  const statusRows = db
    .prepare('SELECT ticket_status, COUNT(*) AS cnt FROM support_tickets GROUP BY ticket_status')
    .all();
  const categoryRows = db
    .prepare('SELECT issue_category, COUNT(*) AS cnt FROM support_tickets GROUP BY issue_category ORDER BY cnt DESC')
    .all();
  const sla = db
    .prepare(
      `SELECT
        ROUND(AVG(response_time_minutes), 1) AS avg_response_minutes,
        ROUND(AVG(resolution_time_minutes), 1) AS avg_resolution_minutes,
        ROUND(AVG(csat_rating), 2) AS avg_csat,
        COUNT(csat_rating) AS csat_count
       FROM support_tickets`
    )
    .get();

  const csatDistRows = db
    .prepare('SELECT csat_rating AS rating, COUNT(*) AS cnt FROM support_tickets WHERE csat_rating IS NOT NULL GROUP BY csat_rating ORDER BY csat_rating DESC')
    .all();

  const recentFeedback = db
    .prepare(
      `SELECT t.ticket_id, t.subject, t.csat_rating, t.csat_feedback, t.csat_comments, t.csat_submitted_at, u.name AS customer_name
       FROM support_tickets t
       JOIN users u ON u.id = t.user_id
       WHERE t.csat_rating IS NOT NULL
       ORDER BY t.csat_submitted_at DESC
       LIMIT 10`
    )
    .all();

  const chatSessionsCount = db.prepare('SELECT COUNT(*) AS cnt FROM chat_sessions').get().cnt;
  const chatMessagesCount = db.prepare('SELECT COUNT(*) AS cnt FROM chat_messages').get().cnt;

  return {
    totalTickets,
    escalatedCount,
    escalationRatePercent: totalTickets ? Math.round((escalatedCount / totalTickets) * 1000) / 10 : 0,
    byStatus: Object.fromEntries(statusRows.map((r) => [r.ticket_status, r.cnt])),
    byCategory: categoryRows,
    avgResponseMinutes: sla.avg_response_minutes ?? 0,
    avgResolutionMinutes: sla.avg_resolution_minutes ?? 0,
    avgCsat: sla.avg_csat ?? 0,
    csatCount: sla.csat_count ?? 0,
    csatDistribution: csatDistRows,
    recentFeedback,
    chatMetrics: {
      totalSessions: chatSessionsCount,
      totalMessages: chatMessagesCount,
    },
  };
}

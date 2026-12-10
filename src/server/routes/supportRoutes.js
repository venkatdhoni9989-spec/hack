import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  createSupportTicketRecord,
  listSupportTickets,
  findTicketRow,
  serializeTicket,
  updateSupportTicketRecord,
  addTicketMessage,
  submitTicketCsat,
  getSupportAnalytics,
} from '../services/supportService.js';

export function registerSupportRoutes(app, db) {
  app.post('/api/support/tickets', requireAuth, (req, res) => {
    const ticket = createSupportTicketRecord(db, req.user, req.body || {});
    res.status(201).json({ ticket });
  });

  app.get('/api/support/tickets', requireAuth, (req, res) => {
    const tickets = listSupportTickets(db, req.user, {
      status: req.query.status,
      priority: req.query.priority,
      category: req.query.category,
    });
    res.json({ tickets });
  });

  app.get('/api/support/analytics', requireRole('agent', 'admin'), (_req, res) => {
    const analytics = getSupportAnalytics(db);
    res.json({ analytics });
  });

  app.get('/api/support/tickets/:id', requireAuth, (req, res) => {
    const row = findTicketRow(db, req.params.id);
    if (!row) {
      return res.status(404).json({ error: 'Support ticket not found.' });
    }
    const isStaff = ['agent', 'admin'].includes(req.user.role);
    if (!isStaff && row.user_id !== req.user.id) {
      return res.status(403).json({ error: 'Forbidden: you do not have permission to view this ticket.' });
    }
    res.json({ ticket: serializeTicket(row, req.user) });
  });

  app.patch('/api/support/tickets/:id', requireAuth, (req, res) => {
    const ticket = updateSupportTicketRecord(db, req.user, req.params.id, req.body || {});
    res.json({ ticket });
  });

  app.post('/api/support/tickets/:id/messages', requireAuth, (req, res) => {
    const ticket = addTicketMessage(db, req.user, req.params.id, req.body?.message, {
      next_status: req.body?.next_status,
    });
    res.status(201).json({ ticket });
  });

  app.post('/api/support/tickets/:id/csat', requireAuth, (req, res) => {
    const ticket = submitTicketCsat(db, req.user, req.params.id, req.body || {});
    res.json({ ticket });
  });
}

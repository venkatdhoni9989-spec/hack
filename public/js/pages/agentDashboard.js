import { apiRequest, esc, statusBadgeClass, formatTime } from '../api.js';
import { appState } from '../state.js';

const STATUS_OPTIONS = ['Open', 'In Progress', 'Waiting for User', 'Resolved', 'Closed'];

export async function renderAgentDashboardPage(root) {
  if (!appState.user || !['agent', 'admin'].includes(appState.user.role)) {
    root.innerHTML = `
      <div class="card">
        <h2>Customer Service Agent Dashboard</h2>
        <div class="alert alert-error">Access restricted: Sign in as a Support Agent or Administrator to access the Customer Service Desk.</div>
      </div>
    `;
    return;
  }

  let statusFilter = '';
  let selectedId = null;

  async function loadAndRender() {
    root.innerHTML = `<div class="loading-box">Loading Customer Service Desk...</div>`;
    const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
    const [ticketsData, agentsData] = await Promise.all([
      apiRequest(`/api/support/tickets${qs}`),
      apiRequest('/api/auth/agents'),
    ]);

    const tickets = ticketsData.tickets || [];
    const agents = agentsData.agents || [];
    if (!selectedId && tickets.length) selectedId = tickets[0].ticket_id;
    const active = tickets.find((t) => t.ticket_id === selectedId) || tickets[0] || null;

    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h2>Customer Service Support Desk</h2>
          <div style="display:flex; gap:0.5rem; align-items:center;">
            <select id="desk-status-filter">
              <option value="">All Statuses</option>
              ${STATUS_OPTIONS.map((s) => `<option value="${s}" ${statusFilter === s ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
            <button type="button" class="btn btn-secondary btn-sm" id="desk-refresh-btn">Refresh</button>
          </div>
        </div>

        <div class="ticket-layout">
          <div>
            ${
              tickets.length
                ? tickets
                    .map(
                      (t) => `
                  <div class="ticket-list-item ${active?.ticket_id === t.ticket_id ? 'selected' : ''}" data-tid="${esc(t.ticket_id)}">
                    <div style="display:flex; justify-content:space-between; align-items:center;">
                      <strong>${esc(t.ticket_id)}</strong>
                      <span class="badge ${statusBadgeClass(t.ticket_status)}">${esc(t.ticket_status)}</span>
                    </div>
                    <div style="font-size:0.88rem; font-weight:600; margin:0.2rem 0;">${esc(t.subject)}</div>
                    <div style="font-size:0.76rem; color:var(--text-muted);">
                      ${esc(t.customer_name || 'Customer')} · ${esc(t.priority)} · ${esc(t.issue_category)}
                      ${t.escalated_from_chat ? '<span class="badge badge-amber" style="margin-left:4px;">Chatbot Escalation</span>' : ''}
                    </div>
                  </div>
                `
                    )
                    .join('')
                : `<p style="color:var(--text-muted);">No support tickets match the selected filter.</p>`
            }
          </div>

          <div>
            ${
              active
                ? `
              <div class="card" style="margin:0;">
                <div class="card-header">
                  <div>
                    <h3 style="margin:0;">${esc(active.ticket_id)}: ${esc(active.subject)}</h3>
                    <div style="font-size:0.8rem; color:var(--text-muted);">
                      Customer: <strong>${esc(active.customer_name)}</strong> (${esc(active.customer_email || '')})<br/>
                      Response Time: <strong>${active.response_time_minutes != null ? `${active.response_time_minutes} min` : 'Pending'}</strong> ·
                      Resolution Time: <strong>${active.resolution_time_minutes != null ? `${active.resolution_time_minutes} min` : 'Open'}</strong>
                    </div>
                  </div>
                  <span class="badge ${statusBadgeClass(active.ticket_status)}">${esc(active.ticket_status)}</span>
                </div>

                <form id="ticket-meta-form" class="form-grid" style="margin-bottom:1rem; padding-bottom:0.9rem; border-bottom:1px solid var(--border);">
                  <label>Ticket Status
                    <select name="ticket_status">
                      ${STATUS_OPTIONS.map((s) => `<option value="${s}" ${active.ticket_status === s ? 'selected' : ''}>${s}</option>`).join('')}
                    </select>
                  </label>
                  <label>Priority
                    <select name="priority">
                      ${['low', 'medium', 'high', 'urgent'].map((p) => `<option value="${p}" ${active.priority === p ? 'selected' : ''}>${p}</option>`).join('')}
                    </select>
                  </label>
                  <label>Assign Agent
                    <select name="assigned_support_agent">
                      <option value="">Unassigned</option>
                      ${agents.map((a) => `<option value="${a.id}" ${active.assigned_support_agent === a.id ? 'selected' : ''}>${esc(a.name)} (${esc(a.role)})</option>`).join('')}
                    </select>
                  </label>
                  <div style="display:flex; align-items:flex-end;">
                    <button type="submit" class="btn btn-primary btn-sm">Update Ticket</button>
                  </div>
                </form>

                <h4 style="margin:0 0 0.5rem;">Conversation History</h4>
                <div class="thread-box" style="margin-bottom:0.9rem;">
                  ${active.conversation_history
                    .map(
                      (m) => `
                    <div class="thread-msg ${['agent', 'admin'].includes(m.senderRole) ? 'staff' : ''}">
                      <div class="thread-msg-head">
                        <strong>${esc(m.senderName)} (${esc(m.senderRole)})</strong>
                        <span>${esc(formatTime(m.timestamp))}</span>
                      </div>
                      <div>${esc(m.message)}</div>
                    </div>
                  `
                    )
                    .join('')}
                </div>

                <form id="agent-reply-form" class="stack-form" style="margin-bottom:1rem;">
                  <label>Reply to Customer
                    <textarea name="message" rows="2" required placeholder="Write a public reply to the customer..."></textarea>
                  </label>
                  <div style="display:flex; gap:0.5rem; align-items:center;">
                    <button type="submit" class="btn btn-teal btn-sm">Send Customer Reply</button>
                    <select name="next_status" style="width:auto;">
                      <option value="">Auto-update status</option>
                      ${STATUS_OPTIONS.map((s) => `<option value="${s}">Set status: ${s}</option>`).join('')}
                    </select>
                  </div>
                </form>

                <h4 style="margin:0 0 0.5rem;">Internal Staff Notes (Hidden from Customer)</h4>
                ${
                  (active.internal_notes || []).length
                    ? active.internal_notes
                        .map(
                          (n) => `
                        <div class="internal-note">
                          <strong>${esc(n.authorName)}</strong> (${esc(formatTime(n.timestamp))}): ${esc(n.note)}
                        </div>
                      `
                        )
                        .join('')
                    : `<p style="font-size:0.82rem; color:var(--text-muted);">No internal notes yet.</p>`
                }
                <form id="internal-note-form" style="display:flex; gap:0.5rem; margin-top:0.5rem;">
                  <input type="text" name="internal_note" required placeholder="Add internal note..." style="flex:1;" />
                  <button type="submit" class="btn btn-secondary btn-sm">Add Note</button>
                </form>
              </div>
            `
                : `<p style="color:var(--text-muted);">Select a ticket from the queue.</p>`
            }
          </div>
        </div>
      </div>
    `;

    root.querySelector('#desk-status-filter')?.addEventListener('change', (e) => {
      statusFilter = e.target.value;
      selectedId = null;
      loadAndRender();
    });

    root.querySelector('#desk-refresh-btn')?.addEventListener('click', loadAndRender);

    root.querySelectorAll('.ticket-list-item').forEach((el) => {
      el.addEventListener('click', () => {
        selectedId = el.getAttribute('data-tid');
        loadAndRender();
      });
    });

    root.querySelector('#ticket-meta-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await apiRequest(`/api/support/tickets/${active.ticket_id}`, {
        method: 'PATCH',
        body: {
          ticket_status: fd.get('ticket_status'),
          priority: fd.get('priority'),
          assigned_support_agent: fd.get('assigned_support_agent') || null,
        },
      });
      loadAndRender();
    });

    root.querySelector('#agent-reply-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      await apiRequest(`/api/support/tickets/${active.ticket_id}/messages`, {
        method: 'POST',
        body: {
          message: fd.get('message'),
          next_status: fd.get('next_status') || undefined,
        },
      });
      loadAndRender();
    });

    root.querySelector('#internal-note-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const note = new FormData(e.target).get('internal_note');
      await apiRequest(`/api/support/tickets/${active.ticket_id}`, {
        method: 'PATCH',
        body: { internal_note: note },
      });
      loadAndRender();
    });
  }

  await loadAndRender();
}

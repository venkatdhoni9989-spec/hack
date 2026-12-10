import { apiRequest, esc, statusBadgeClass, formatTime } from '../api.js';
import { appState } from '../state.js';

export async function renderSupportPortalPage(root, chatbot) {
  if (!appState.user) {
    root.innerHTML = `
      <div class="card">
        <h2>Customer Support Portal</h2>
        <div class="alert alert-info">Please sign in to view your support tickets, reply to agents, or submit satisfaction feedback.</div>
        <button type="button" class="btn btn-primary" id="support-login-btn">Sign In</button>
      </div>
    `;
    root.querySelector('#support-login-btn')?.addEventListener('click', () => document.getElementById('open-auth-btn')?.click());
    return;
  }

  let selectedTicketId = null;

  async function loadAndRender() {
    root.innerHTML = `<div class="loading-box">Loading your support tickets...</div>`;
    const data = await apiRequest('/api/support/tickets');
    const tickets = data.tickets || [];
    if (!selectedTicketId && tickets.length) selectedTicketId = tickets[0].ticket_id;
    const active = tickets.find((t) => t.ticket_id === selectedTicketId) || tickets[0] || null;

    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h2>Create New Support Ticket</h2>
          <button type="button" class="btn btn-secondary btn-sm" id="support-ask-ai">Ask AI Chatbot First</button>
        </div>
        <form id="new-ticket-form" class="stack-form">
          <div class="form-grid">
            <label>Subject * <input name="subject" required placeholder="Brief summary of your question or issue" /></label>
            <label>Category
              <select name="issue_category">
                <option value="lost_report">Lost Report</option>
                <option value="found_report">Found Report</option>
                <option value="matching">AI Matching</option>
                <option value="verification">Verification</option>
                <option value="recovery">Recovery &amp; Pickup</option>
                <option value="complaint">Complaint / Dispute</option>
                <option value="technical">Technical</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label>Priority
              <select name="priority">
                <option value="low">Low</option>
                <option value="medium" selected>Medium</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </label>
          </div>
          <label>Description * <textarea name="description" rows="2" required placeholder="Provide details, report code, or claim code..."></textarea></label>
          <div id="ticket-create-msg"></div>
          <div><button type="submit" class="btn btn-primary">Submit Support Ticket</button></div>
        </form>
      </div>

      <div class="ticket-layout">
        <div class="card">
          <div class="card-header"><h3>My Tickets (${tickets.length})</h3></div>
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
                    <div style="font-size:0.88rem; font-weight:600; margin:0.25rem 0;">${esc(t.subject)}</div>
                    <div style="font-size:0.76rem; color:var(--text-muted);">
                      ${esc(t.issue_category)} · Priority: ${esc(t.priority)} ${t.escalated_from_chat ? '· Escalated from AI Chat' : ''}
                    </div>
                  </div>
                `
                  )
                  .join('')
              : `<p style="color:var(--text-muted);">You have not created any support tickets yet.</p>`
          }
        </div>

        <div class="card">
          ${
            active
              ? `
            <div class="card-header">
              <div>
                <h2 style="font-size:1.1rem;">${esc(active.ticket_id)}: ${esc(active.subject)}</h2>
                <div style="font-size:0.8rem; color:var(--text-muted);">
                  Category: ${esc(active.issue_category)} · Priority: <strong>${esc(active.priority)}</strong> · Agent: ${esc(active.assigned_agent_name || 'Unassigned')}
                </div>
              </div>
              <span class="badge ${statusBadgeClass(active.ticket_status)}">${esc(active.ticket_status)}</span>
            </div>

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

            <form id="user-reply-form" class="stack-form" style="margin-bottom:1rem;">
              <label>Reply to Support <textarea name="message" rows="2" required placeholder="Type your reply..."></textarea></label>
              <div><button type="submit" class="btn btn-primary btn-sm">Send Reply</button></div>
            </form>

            ${
              ['Resolved', 'Closed'].includes(active.ticket_status)
                ? active.csat_rating
                  ? `
                  <div class="alert alert-success">
                    <strong>Thank you for your feedback!</strong> You rated this support experience <strong>${esc(active.csat_rating)}/5 ★</strong>
                    ${active.csat_feedback ? ` (${esc(active.csat_feedback)})` : ''}
                    ${active.csat_comments ? `<div style="margin-top:0.25rem;">"${esc(active.csat_comments)}"</div>` : ''}
                  </div>
                `
                  : `
                  <div class="card" style="background:var(--surface-alt); margin:0;">
                    <h3 style="margin-top:0;">Rate Your Support Experience (CSAT)</h3>
                    <form id="csat-form" class="stack-form">
                      <div>
                        <div style="font-size:0.84rem; font-weight:600; margin-bottom:0.3rem;">Satisfaction Rating *</div>
                        <div class="star-row" id="csat-stars">
                          ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star-btn active" data-star="${n}">★</button>`).join('')}
                        </div>
                        <input type="hidden" name="rating" id="csat-rating-val" value="5" />
                      </div>
                      <label>Feedback Highlight
                        <select name="feedback">
                          <option value="Fast response">Fast response</option>
                          <option value="Helpful resolution">Helpful resolution</option>
                          <option value="Clear communication">Clear communication</option>
                          <option value="Could be faster">Could be faster</option>
                          <option value="Issue unresolved">Issue unresolved</option>
                        </select>
                      </label>
                      <label>Optional Comments <textarea name="comments" rows="2" placeholder="Share any extra comments..."></textarea></label>
                      <div><button type="submit" class="btn btn-teal btn-sm">Submit CSAT Feedback</button></div>
                    </form>
                  </div>
                `
                : ''
            }
          `
              : `<p style="color:var(--text-muted);">Select a ticket to inspect its conversation history.</p>`
          }
        </div>
      </div>
    `;

    root.querySelector('#support-ask-ai')?.addEventListener('click', () => {
      chatbot.openWithPrompt('I need help with a support issue');
    });

    root.querySelectorAll('.ticket-list-item').forEach((el) => {
      el.addEventListener('click', () => {
        selectedTicketId = el.getAttribute('data-tid');
        loadAndRender();
      });
    });

    root.querySelector('#new-ticket-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      const msgEl = root.querySelector('#ticket-create-msg');
      try {
        const res = await apiRequest('/api/support/tickets', { method: 'POST', body });
        selectedTicketId = res.ticket.ticket_id;
        loadAndRender();
      } catch (err) {
        msgEl.innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
      }
    });

    root.querySelector('#user-reply-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const message = new FormData(e.target).get('message');
      try {
        await apiRequest(`/api/support/tickets/${active.ticket_id}/messages`, {
          method: 'POST',
          body: { message },
        });
        loadAndRender();
      } catch (err) {
        alert(err.message);
      }
    });

    root.querySelectorAll('#csat-stars .star-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = Number(btn.getAttribute('data-star'));
        root.querySelector('#csat-rating-val').value = String(val);
        root.querySelectorAll('#csat-stars .star-btn').forEach((s) => {
          s.classList.toggle('active', Number(s.getAttribute('data-star')) <= val);
        });
      });
    });

    root.querySelector('#csat-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      try {
        await apiRequest(`/api/support/tickets/${active.ticket_id}/csat`, {
          method: 'POST',
          body: {
            rating: Number(body.rating),
            feedback: body.feedback,
            comments: body.comments,
          },
        });
        loadAndRender();
      } catch (err) {
        alert(err.message);
      }
    });
  }

  await loadAndRender();
}

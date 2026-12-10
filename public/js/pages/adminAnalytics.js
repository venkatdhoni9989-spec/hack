import { apiRequest, esc } from '../api.js';
import { appState } from '../state.js';

export async function renderAdminAnalyticsPage(root) {
  if (!appState.user || !['agent', 'admin'].includes(appState.user.role)) {
    root.innerHTML = `
      <div class="card">
        <h2>Administrator Support &amp; CSAT Analytics</h2>
        <div class="alert alert-error">Access restricted: Sign in as an Administrator or Support Agent to view analytics.</div>
      </div>
    `;
    return;
  }

  root.innerHTML = `<div class="loading-box">Loading customer support analytics...</div>`;
  const data = await apiRequest('/api/support/analytics');
  const a = data.analytics;

  root.innerHTML = `
    <section class="stats-grid">
      <div class="stat-card">
        <div class="stat-label">Total Support Tickets</div>
        <div class="stat-value">${esc(a.totalTickets)}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Chatbot Escalation Rate</div>
        <div class="stat-value">${esc(a.escalationRatePercent)}%</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Avg First Response</div>
        <div class="stat-value">${esc(a.avgResponseMinutes)} min</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Avg Resolution Time</div>
        <div class="stat-value">${esc(a.avgResolutionMinutes)} min</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Average CSAT Rating</div>
        <div class="stat-value">${esc(a.avgCsat)} / 5 ★</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Chatbot Interactions</div>
        <div class="stat-value">${esc(a.chatMetrics.totalMessages)} msgs</div>
      </div>
    </section>

    <div class="grid-2">
      <section class="card">
        <div class="card-header"><h3>Ticket Status Breakdown</h3></div>
        ${['Open', 'In Progress', 'Waiting for User', 'Resolved', 'Closed']
          .map((st) => {
            const count = a.byStatus[st] || 0;
            const pct = a.totalTickets ? Math.round((count / a.totalTickets) * 100) : 0;
            return `
              <div class="bar-row">
                <span style="width:130px;">${esc(st)}</span>
                <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
                <strong>${esc(count)}</strong>
              </div>
            `;
          })
          .join('')}
      </section>

      <section class="card">
        <div class="card-header"><h3>CSAT Rating Distribution (${esc(a.csatCount)} reviews)</h3></div>
        ${[5, 4, 3, 2, 1]
          .map((star) => {
            const found = a.csatDistribution.find((d) => d.rating === star);
            const count = found ? found.cnt : 0;
            const pct = a.csatCount ? Math.round((count / a.csatCount) * 100) : 0;
            return `
              <div class="bar-row">
                <span style="width:70px;">${star} ★</span>
                <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
                <strong>${esc(count)}</strong>
              </div>
            `;
          })
          .join('')}
      </section>
    </div>

    <div class="grid-2">
      <section class="card">
        <div class="card-header"><h3>Tickets by Category</h3></div>
        ${
          a.byCategory.length
            ? a.byCategory
                .map((c) => {
                  const pct = a.totalTickets ? Math.round((c.cnt / a.totalTickets) * 100) : 0;
                  return `
                    <div class="bar-row">
                      <span style="width:120px;">${esc(c.issue_category)}</span>
                      <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
                      <strong>${esc(c.cnt)}</strong>
                    </div>
                  `;
                })
                .join('')
            : `<p style="color:var(--text-muted);">No ticket data yet.</p>`
        }
      </section>

      <section class="card">
        <div class="card-header"><h3>Recent Customer Satisfaction Feedback</h3></div>
        ${
          a.recentFeedback.length
            ? a.recentFeedback
                .map(
                  (f) => `
                <div style="border-bottom:1px solid var(--border); padding:0.55rem 0;">
                  <div style="display:flex; justify-content:space-between; font-size:0.85rem;">
                    <strong>${esc(f.ticket_id)} · ${esc(f.customer_name)}</strong>
                    <span>${'★'.repeat(f.csat_rating)} (${esc(f.csat_rating)}/5)</span>
                  </div>
                  <div style="font-size:0.8rem; color:var(--text-muted);">${esc(f.csat_feedback)}</div>
                  ${f.csat_comments ? `<div style="font-size:0.83rem; margin-top:0.2rem;">"${esc(f.csat_comments)}"</div>` : ''}
                </div>
              `
                )
                .join('')
            : `<p style="color:var(--text-muted);">No CSAT feedback submitted yet.</p>`
        }
      </section>
    </div>
  `;
}

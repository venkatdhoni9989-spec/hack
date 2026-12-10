import { apiRequest, esc, statusBadgeClass } from '../api.js';
import { appState } from '../state.js';

export async function renderMatchesClaimsPage(root, chatbot) {
  if (!appState.user) {
    root.innerHTML = `
      <div class="card">
        <h2>AI Matches, Ownership Verification &amp; Recovery</h2>
        <div class="alert alert-info">Please sign in to view your personalized AI matches, verification status, and recovery pickup codes.</div>
        <button type="button" class="btn btn-primary" id="matches-login-btn">Sign In</button>
      </div>
    `;
    root.querySelector('#matches-login-btn')?.addEventListener('click', () => document.getElementById('open-auth-btn')?.click());
    return;
  }

  root.innerHTML = `<div class="loading-box">Loading AI matches and claims...</div>`;
  const [matchesData, claimsData] = await Promise.all([
    apiRequest('/api/matches'),
    apiRequest('/api/claims'),
  ]);

  const matches = matchesData.matches || [];
  const claims = claimsData.claims || [];
  const isStaff = ['agent', 'admin'].includes(appState.user.role);

  root.innerHTML = `
    <div class="card">
      <div class="card-header">
        <h2>AI-Generated Match Candidates</h2>
        <button type="button" class="btn btn-secondary btn-sm" id="explain-scoring-btn">Ask AI How Match Scoring Works</button>
      </div>
      <div class="items-grid">
        ${
          matches.length
            ? matches
                .map(
                  (m) => `
                <article class="item-card">
                  <div style="display:flex; justify-content:space-between; align-items:center;">
                    <span class="badge badge-teal">${esc(m.match_score)}% AI Match</span>
                    <span class="badge">${esc(m.lost_item.report_code)} ↔ ${esc(m.found_item.report_code)}</span>
                  </div>
                  <h3 style="margin:0; font-size:0.98rem;">${esc(m.found_item.title)}</h3>
                  <div style="font-size:0.82rem; color:var(--text-muted);">
                    Matched against your lost item: <strong>${esc(m.lost_item.title)}</strong><br/>
                    Custody Desk: <strong>${esc(m.found_item.custody_location)}</strong>
                  </div>
                  <div style="font-size:0.8rem; background:var(--surface-alt); padding:0.55rem; border-radius:8px; border:1px solid var(--border);">
                    <strong>Score Breakdown:</strong><br/>
                    Category ${esc(m.score_breakdown.categoryScore)}% · Title ${esc(m.score_breakdown.titleScore)}% · Desc ${esc(m.score_breakdown.descriptionScore)}% · Color/Brand ${esc(m.score_breakdown.colorBrandScore)}% · Location ${esc(m.score_breakdown.locationScore)}%
                    <div style="margin-top:0.25rem; color:var(--text-muted);">${esc(m.score_breakdown.explanation)}</div>
                  </div>
                  <div style="display:flex; gap:0.4rem; flex-wrap:wrap;">
                    <button class="btn btn-primary btn-sm submit-claim-btn" data-found="${esc(m.found_item.report_code)}" data-lost="${esc(m.lost_item.report_code)}">Submit Verification Claim</button>
                    <button class="btn btn-secondary btn-sm ask-match-ai-btn" data-code="${esc(m.lost_item.report_code)}">Ask AI</button>
                  </div>
                </article>
              `
                )
                .join('')
            : `<p style="color:var(--text-muted);">No AI matches found for your reports yet.</p>`
        }
      </div>
    </div>

    <div class="card">
      <div class="card-header">
        <h2>Ownership Verification &amp; Recovery Status</h2>
      </div>
      <div class="items-grid">
        ${
          claims.length
            ? claims
                .map(
                  (c) => `
                <article class="item-card">
                  <div style="display:flex; justify-content:space-between; align-items:center;">
                    <strong>${esc(c.claim_code)}</strong>
                    <span class="badge ${statusBadgeClass(c.verification_status)}">${esc(c.verification_status)}</span>
                  </div>
                  <div style="font-size:0.9rem; font-weight:600;">${esc(c.found_title)} (${esc(c.found_code)})</div>
                  <div style="font-size:0.82rem; color:var(--text-muted);">
                    Recovery Status: <span class="badge ${statusBadgeClass(c.recovery_status)}">${esc(c.recovery_status)}</span><br/>
                    Pickup Desk: ${esc(c.pickup_location || c.custody_location)}<br/>
                    ${c.pickup_code ? `Pickup Code: <strong>${esc(c.pickup_code)}</strong>` : 'Pickup code issued upon verification approval.'}
                  </div>
                  <div style="font-size:0.8rem;"><strong>Submitted Proof:</strong> ${esc(c.submitted_proof)}</div>
                  ${
                    isStaff && c.verification_status !== 'verified'
                      ? `<div style="display:flex; gap:0.4rem; margin-top:0.35rem;">
                           <button class="btn btn-teal btn-sm staff-verify-btn" data-claim="${esc(c.claim_code)}" data-status="verified">Staff: Approve &amp; Issue Code</button>
                           <button class="btn btn-secondary btn-sm staff-verify-btn" data-claim="${esc(c.claim_code)}" data-status="rejected">Reject</button>
                         </div>`
                      : ''
                  }
                </article>
              `
                )
                .join('')
            : `<p style="color:var(--text-muted);">No verification claims submitted yet.</p>`
        }
      </div>
    </div>
  `;

  root.querySelector('#explain-scoring-btn')?.addEventListener('click', () => {
    chatbot.openWithPrompt('How are AI match scores calculated and explained?');
  });

  root.querySelectorAll('.ask-match-ai-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      chatbot.openWithPrompt(`Explain the AI matches for ${btn.getAttribute('data-code')}`);
    });
  });

  root.querySelectorAll('.submit-claim-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const foundCode = btn.getAttribute('data-found');
      const lostCode = btn.getAttribute('data-lost');
      const proof = window.prompt(`Enter ownership proof for ${foundCode} (serial number, contents, unique marks):`);
      if (!proof) return;
      try {
        await apiRequest('/api/claims', {
          method: 'POST',
          body: { found_code: foundCode, lost_code: lostCode, submitted_proof: proof },
        });
        renderMatchesClaimsPage(root, chatbot);
      } catch (err) {
        alert(err.message);
      }
    });
  });

  root.querySelectorAll('.staff-verify-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const claimCode = btn.getAttribute('data-claim');
      const status = btn.getAttribute('data-status');
      try {
        await apiRequest(`/api/claims/${claimCode}/review`, {
          method: 'PATCH',
          body: { verification_status: status },
        });
        renderMatchesClaimsPage(root, chatbot);
      } catch (err) {
        alert(err.message);
      }
    });
  });
}

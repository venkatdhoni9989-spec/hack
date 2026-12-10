import { apiRequest, esc } from '../api.js';
import { appState } from '../state.js';

export async function renderHomePage(root, chatbot) {
  root.innerHTML = `<div class="loading-box">Loading overview...</div>`;
  let stats = { lostCount: 0, foundCount: 0, matchesCount: 0, recoveredCount: 0 };
  try {
    stats = await apiRequest('/api/stats/overview');
  } catch {
    // non-fatal
  }

  root.innerHTML = `
    <section class="hero-card">
      <div>
        <h1>Intelligent Lost &amp; Found Recovery Platform</h1>
        <p>
          Report lost or found belongings, inspect AI match confidence scores, track ownership verification,
          and get 24/7 verified assistance from our AI Customer Service Assistant with instant human escalation.
        </p>
        <div class="hero-actions">
          <a href="#/lost" class="btn btn-primary">Report Lost Item</a>
          <a href="#/found" class="btn btn-teal">Report Found Item</a>
          <button type="button" class="btn btn-secondary" id="hero-ask-ai">Ask AI Support</button>
        </div>
      </div>
      <div class="card" style="color:var(--text); margin:0;">
        <h3 style="margin-top:0;">AI Customer Service Capabilities</h3>
        <ul style="margin:0.5rem 0 0; padding-left:1.1rem; font-size:0.86rem; color:var(--text-muted);">
          <li>Guided Lost &amp; Found reporting with confirmation</li>
          <li>Real-time AI match score explanations</li>
          <li>Verification &amp; recovery pickup code tracking</li>
          <li>RAG-grounded FAQs &amp; policy guidance</li>
          <li>Seamless human support ticket handover</li>
        </ul>
      </div>
    </section>

    <section class="stats-grid">
      <div class="stat-card">
        <div class="stat-label">Active Lost Reports</div>
        <div class="stat-value">${esc(stats.lostCount)}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Found Submissions</div>
        <div class="stat-value">${esc(stats.foundCount)}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">AI Candidate Matches</div>
        <div class="stat-value">${esc(stats.matchesCount)}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Verified Recoveries</div>
        <div class="stat-value">${esc(stats.recoveredCount)}</div>
      </div>
    </section>

    <div class="grid-2">
      <section class="card">
        <div class="card-header">
          <h2>Quick Start Prompts for AI Chatbot</h2>
        </div>
        <p style="font-size:0.88rem; color:var(--text-muted);">Click any scenario below to launch the floating AI Customer Service Chatbot:</p>
        <div style="display:flex; flex-wrap:wrap; gap:0.5rem;">
          <button class="btn btn-secondary btn-sm quick-chat-btn" data-prompt="Track my report LF-2026-101">Track Report LF-2026-101</button>
          <button class="btn btn-secondary btn-sm quick-chat-btn" data-prompt="Explain my AI match score for LF-2026-101">Explain AI Match Score</button>
          <button class="btn btn-secondary btn-sm quick-chat-btn" data-prompt="Check my recovery and pickup code">Check Recovery Code</button>
          <button class="btn btn-secondary btn-sm quick-chat-btn" data-prompt="How does ownership verification work?">Verification Rules (RAG)</button>
          <button class="btn btn-secondary btn-sm quick-chat-btn" data-prompt="I want to report a lost blue backpack">Report Lost Item</button>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <h2>Account Status</h2>
        </div>
        ${
          appState.user
            ? `<p>Signed in as <strong>${esc(appState.user.name)}</strong> (${esc(appState.user.email)}) with role <span class="badge badge-blue">${esc(appState.user.role)}</span>.</p>
               <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
                 <a href="#/matches" class="btn btn-primary btn-sm">View My Matches &amp; Claims</a>
                 <a href="#/support" class="btn btn-secondary btn-sm">My Support Tickets</a>
                 ${
                   ['agent', 'admin'].includes(appState.user.role)
                     ? `<a href="#/agent-desk" class="btn btn-teal btn-sm">Open Support Desk</a>`
                     : ''
                 }
               </div>`
            : `<p style="color:var(--text-muted);">You are browsing in guest mode. Sign in with one of the demo accounts to report items, track personal claims, or test human support dashboards.</p>
               <button type="button" class="btn btn-primary btn-sm" id="home-signin-btn">Sign In / Switch Demo Account</button>`
        }
      </section>
    </div>
  `;

  root.querySelector('#hero-ask-ai')?.addEventListener('click', () => chatbot.openWithPrompt(''));
  root.querySelector('#home-signin-btn')?.addEventListener('click', () => document.getElementById('open-auth-btn')?.click());
  root.querySelectorAll('.quick-chat-btn').forEach((btn) => {
    btn.addEventListener('click', () => chatbot.openWithPrompt(btn.getAttribute('data-prompt')));
  });
}

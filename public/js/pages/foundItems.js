import { apiRequest, esc, statusBadgeClass } from '../api.js';
import { appState } from '../state.js';

export async function renderFoundItemsPage(root, chatbot) {
  let query = '';

  async function loadAndRender() {
    root.innerHTML = `<div class="loading-box">Loading found items...</div>`;
    let items = [];
    try {
      const qs = query ? `?q=${encodeURIComponent(query)}` : '';
      const data = await apiRequest(`/api/found-items${qs}`);
      items = data.items || [];
    } catch {
      items = [];
    }

    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h2>Found Item Submissions</h2>
          <div style="display:flex; gap:0.5rem;">
            <input type="search" id="found-search-input" value="${esc(query)}" placeholder="Search found items..." />
            <button type="button" class="btn btn-secondary btn-sm" id="found-search-btn">Search</button>
          </div>
        </div>
        <div class="items-grid">
          ${
            items.length
              ? items
                  .map(
                    (it) => `
                  <article class="item-card">
                    <div style="display:flex; justify-content:space-between; align-items:center;">
                      <strong>${esc(it.report_code)}</strong>
                      <span class="badge ${statusBadgeClass(it.status)}">${esc(it.status)}</span>
                    </div>
                    <h3 style="margin:0; font-size:1rem;">${esc(it.title)}</h3>
                    <p style="margin:0; font-size:0.86rem; color:var(--text-muted);">${esc(it.description)}</p>
                    <div class="item-meta">
                      <span class="badge">${esc(it.category)}</span>
                      ${it.color ? `<span class="badge">${esc(it.color)}</span>` : ''}
                      ${it.brand ? `<span class="badge">${esc(it.brand)}</span>` : ''}
                    </div>
                    <div style="font-size:0.8rem; color:var(--text-muted);">
                      Found at <strong>${esc(it.location_found)}</strong> (${esc(it.date_found)})<br/>
                      Custody: <strong>${esc(it.custody_location)}</strong>
                    </div>
                    <div>
                      <button class="btn btn-secondary btn-sm verify-help-btn" data-code="${esc(it.report_code)}">Ask AI About Verification</button>
                    </div>
                  </article>
                `
                  )
                  .join('')
              : `<p style="color:var(--text-muted);">No found items matched your search.</p>`
          }
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2>Submit a Found Belonging</h2>
        </div>
        ${
          !appState.user
            ? `<div class="alert alert-info">Please sign in to log a found belonging.</div>`
            : `
          <form id="create-found-form" class="stack-form">
            <div class="form-grid">
              <label>Item Title * <input name="title" required placeholder="e.g., Blue Water Bottle" /></label>
              <label>Category
                <select name="category">
                  <option>Wallet/ID</option>
                  <option>Electronics</option>
                  <option>Bag</option>
                  <option>Keys</option>
                  <option>Accessories</option>
                  <option>Other</option>
                </select>
              </label>
              <label>Color <input name="color" placeholder="e.g., Blue" /></label>
              <label>Brand <input name="brand" placeholder="e.g., Sony" /></label>
              <label>Location Found * <input name="location_found" required placeholder="e.g., Main Library" /></label>
              <label>Date Found * <input type="date" name="date_found" required value="${new Date().toISOString().slice(0, 10)}" /></label>
              <label>Custody Desk * <input name="custody_location" required value="Central Lost & Found Desk" /></label>
            </div>
            <label>Public Description * <textarea name="description" rows="2" required placeholder="General visible details only..."></textarea></label>
            <div class="form-grid">
              <label>Private Verification Question (Hidden) <input name="private_verification_question" placeholder="e.g., What sticker is on the bottom?" /></label>
              <label>Private Verification Answer (Hidden) <input name="private_verification_answer" placeholder="Never shown to claimants or chatbot" /></label>
            </div>
            <div id="found-form-msg"></div>
            <div><button type="submit" class="btn btn-teal">Submit Found Item</button></div>
          </form>
        `
        }
      </div>
    `;

    root.querySelector('#found-search-btn')?.addEventListener('click', () => {
      query = root.querySelector('#found-search-input').value.trim();
      loadAndRender();
    });

    root.querySelectorAll('.verify-help-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        chatbot.openWithPrompt(`How do I verify ownership for found item ${btn.getAttribute('data-code')}?`);
      });
    });

    root.querySelector('#create-found-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = Object.fromEntries(new FormData(e.target).entries());
      const msgEl = root.querySelector('#found-form-msg');
      try {
        const res = await apiRequest('/api/found-items', { method: 'POST', body });
        msgEl.innerHTML = `<div class="alert alert-success">Logged <strong>${esc(res.item.report_code)}</strong>! AI Matcher checked ${esc(res.matchesFound)} potential lost match(es).</div>`;
        setTimeout(loadAndRender, 900);
      } catch (err) {
        msgEl.innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
      }
    });
  }

  await loadAndRender();
}

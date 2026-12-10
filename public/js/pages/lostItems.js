import { apiRequest, esc, statusBadgeClass } from '../api.js';
import { appState } from '../state.js';

export async function renderLostItemsPage(root, chatbot) {
  let query = '';
  let mineOnly = false;

  async function loadAndRender() {
    root.innerHTML = `<div class="loading-box">Loading lost items...</div>`;
    let items = [];
    let loadErr = '';
    try {
      const qs = new URLSearchParams();
      if (query) qs.set('q', query);
      if (mineOnly) qs.set('mine', 'true');
      const data = await apiRequest(`/api/lost-items?${qs.toString()}`);
      items = data.items || [];
    } catch (err) {
      loadErr = err.message;
    }

    root.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h2>Lost Item Reports</h2>
          <div style="display:flex; gap:0.5rem; flex-wrap:wrap;">
            <input type="search" id="lost-search-input" value="${esc(query)}" placeholder="Search title, code, location..." />
            ${
              appState.user
                ? `<label style="flex-direction:row; align-items:center; gap:0.35rem; font-weight:500;">
                     <input type="checkbox" id="lost-mine-chk" ${mineOnly ? 'checked' : ''} /> My Reports Only
                   </label>`
                : ''
            }
            <button type="button" class="btn btn-secondary btn-sm" id="lost-search-btn">Search</button>
          </div>
        </div>
        ${loadErr ? `<div class="alert alert-error">${esc(loadErr)}</div>` : ''}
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
                      Lost at <strong>${esc(it.location_lost)}</strong> on ${esc(it.date_lost)}
                    </div>
                    ${
                      it.is_owner
                        ? `<div style="display:flex; gap:0.4rem; flex-wrap:wrap; margin-top:0.25rem;">
                             <button class="btn btn-secondary btn-sm ask-match-btn" data-code="${esc(it.report_code)}">Ask AI About Matches</button>
                             <button class="btn btn-secondary btn-sm edit-lost-btn" data-code="${esc(it.report_code)}" data-desc="${esc(it.description)}">Update</button>
                           </div>`
                        : ''
                    }
                  </article>
                `
                  )
                  .join('')
              : `<p style="color:var(--text-muted);">No lost reports found.</p>`
          }
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h2>Report a Lost Belonging</h2>
        </div>
        ${
          !appState.user
            ? `<div class="alert alert-info">Please sign in to submit a lost-item report (or ask the AI Chatbot once signed in).</div>`
            : `
          <form id="create-lost-form" class="stack-form">
            <div class="form-grid">
              <label>Item Title * <input name="title" required placeholder="e.g., Black Leather Wallet" /></label>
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
              <label>Color <input name="color" placeholder="e.g., Black" /></label>
              <label>Brand <input name="brand" placeholder="e.g., Bellroy" /></label>
              <label>Location Lost * <input name="location_lost" required placeholder="e.g., Terminal 2 Gate B12" /></label>
              <label>Date Lost * <input type="date" name="date_lost" required value="${new Date().toISOString().slice(0, 10)}" /></label>
            </div>
            <label>Public Description * <textarea name="description" rows="2" required placeholder="Visible appearance and general details..."></textarea></label>
            <label>Private Identifying Details (Staff Only) <input name="private_identifying_details" placeholder="Serial number, engraved initials, or card name..." /></label>
            <div id="lost-form-msg"></div>
            <div><button type="submit" class="btn btn-primary">Submit Lost Report</button></div>
          </form>
        `
        }
      </div>
    `;

    root.querySelector('#lost-search-btn')?.addEventListener('click', () => {
      query = root.querySelector('#lost-search-input').value.trim();
      mineOnly = Boolean(root.querySelector('#lost-mine-chk')?.checked);
      loadAndRender();
    });

    root.querySelectorAll('.ask-match-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        chatbot.openWithPrompt(`Find potential matches for ${btn.getAttribute('data-code')}`);
      });
    });

    root.querySelectorAll('.edit-lost-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const code = btn.getAttribute('data-code');
        const nextDesc = window.prompt(`Update description for ${code}:`, btn.getAttribute('data-desc') || '');
        if (!nextDesc) return;
        try {
          await apiRequest(`/api/lost-items/${encodeURIComponent(code)}`, {
            method: 'PATCH',
            body: { description: nextDesc },
          });
          loadAndRender();
        } catch (err) {
          alert(err.message);
        }
      });
    });

    root.querySelector('#create-lost-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = Object.fromEntries(fd.entries());
      const msgEl = root.querySelector('#lost-form-msg');
      try {
        const res = await apiRequest('/api/lost-items', { method: 'POST', body });
        msgEl.innerHTML = `<div class="alert alert-success">Created <strong>${esc(res.item.report_code)}</strong>! AI Matcher found ${esc(res.matchesFound)} potential match(es).</div>`;
        setTimeout(loadAndRender, 900);
      } catch (err) {
        msgEl.innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
      }
    });
  }

  await loadAndRender();
}

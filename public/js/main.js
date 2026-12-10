import { apiRequest, esc } from './api.js';
import { appState, setState } from './state.js';
import { mountChatbot } from './components/chatbot.js';
import { renderHomePage } from './pages/home.js';
import { renderLostItemsPage } from './pages/lostItems.js';
import { renderFoundItemsPage } from './pages/foundItems.js';
import { renderMatchesClaimsPage } from './pages/matchesClaims.js';
import { renderSupportPortalPage } from './pages/supportPortal.js';
import { renderAgentDashboardPage } from './pages/agentDashboard.js';
import { renderAdminAnalyticsPage } from './pages/adminAnalytics.js';

const pageRoot = document.getElementById('page-root');
const userControlsEl = document.getElementById('user-controls');
const authModal = document.getElementById('auth-modal');
const navLinks = document.getElementById('nav-links');

const chatbot = mountChatbot(document.getElementById('chatbot-root'));

function getRoute() {
  const hash = window.location.hash.replace(/^#/, '') || '/';
  return hash.startsWith('/') ? hash : `/${hash}`;
}

function renderTopbarUser() {
  const user = appState.user;
  const isStaff = user && ['agent', 'admin'].includes(user.role);

  document.querySelectorAll('.staff-only').forEach((el) => {
    el.classList.toggle('hidden', !isStaff);
  });

  if (user) {
    userControlsEl.innerHTML = `
      <div class="user-pill">
        <span>${esc(user.name)}</span>
        <span class="role-tag">${esc(user.role)}</span>
      </div>
      <button type="button" class="btn btn-secondary btn-sm" id="open-auth-btn">Switch</button>
      <button type="button" class="btn btn-secondary btn-sm" id="logout-btn">Sign Out</button>
    `;
    userControlsEl.querySelector('#logout-btn')?.addEventListener('click', async () => {
      await apiRequest('/api/auth/logout', { method: 'POST' });
      localStorage.removeItem('lf_chat_session_id');
      setState({ user: null });
      renderCurrentRoute();
    });
  } else {
    userControlsEl.innerHTML = `
      <button type="button" class="btn btn-primary btn-sm" id="open-auth-btn">Sign In</button>
    `;
  }

  userControlsEl.querySelector('#open-auth-btn')?.addEventListener('click', () => {
    authModal.classList.remove('hidden');
  });
}

async function renderCurrentRoute() {
  const route = getRoute();
  appState.currentRoute = route;

  navLinks.querySelectorAll('a').forEach((a) => {
    a.classList.toggle('active', a.getAttribute('data-route') === route);
  });
  navLinks.classList.remove('open');

  renderTopbarUser();

  try {
    if (route === '/lost') await renderLostItemsPage(pageRoot, chatbot);
    else if (route === '/found') await renderFoundItemsPage(pageRoot, chatbot);
    else if (route === '/matches') await renderMatchesClaimsPage(pageRoot, chatbot);
    else if (route === '/support') await renderSupportPortalPage(pageRoot, chatbot);
    else if (route === '/agent-desk') await renderAgentDashboardPage(pageRoot);
    else if (route === '/analytics') await renderAdminAnalyticsPage(pageRoot);
    else await renderHomePage(pageRoot, chatbot);
  } catch (err) {
    pageRoot.innerHTML = `<div class="alert alert-error">Failed to load page: ${esc(err.message)}</div>`;
  }
}

// Auth Modal Events
document.getElementById('close-auth-modal')?.addEventListener('click', () => {
  authModal.classList.add('hidden');
});

authModal?.addEventListener('click', (e) => {
  if (e.target === authModal) authModal.classList.add('hidden');
});

async function performLogin(email, password) {
  const errBox = document.getElementById('login-error');
  errBox.classList.add('hidden');
  try {
    const res = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    authModal.classList.add('hidden');
    setState({ user: res.user });
    renderCurrentRoute();
  } catch (err) {
    errBox.textContent = err.message;
    errBox.classList.remove('hidden');
  }
}

document.getElementById('login-form')?.addEventListener('submit', (e) => {
  e.preventDefault();
  const email = document.getElementById('login-email').value;
  const password = document.getElementById('login-password').value;
  performLogin(email, password);
});

document.querySelectorAll('.demo-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    performLogin(btn.getAttribute('data-email'), btn.getAttribute('data-pass'));
  });
});

document.getElementById('mobile-nav-toggle')?.addEventListener('click', () => {
  navLinks.classList.toggle('open');
});

window.addEventListener('hashchange', renderCurrentRoute);

// Boot
(async () => {
  try {
    const me = await apiRequest('/api/auth/me');
    setState({ user: me.user || null });
  } catch {
    setState({ user: null });
  }
  await renderCurrentRoute();
})();

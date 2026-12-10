import { apiRequest, esc, formatSimpleMarkdown, formatTime } from '../api.js';
import { appState, subscribeState } from '../state.js';

export function mountChatbot(rootEl) {
  let lastUserId = appState.user?.id || null;

  const chatState = {
    isOpen: false,
    isExpanded: false,
    isLoadingHistory: false,
    isTyping: false,
    error: '',
    sessionId: localStorage.getItem('lf_chat_session_id') || '',
    activeAgent: 'CustomerIntentAgent',
    messages: [],
    quickReplies: ['Report Lost Item', 'Report Found Item', 'Check AI Matches', 'Track My Reports', 'Talk to Human Support'],
  };

  function renderRichMetaCards(m) {
    const meta = m.metadata || {};
    const parts = [];
    if (meta.ticket?.ticket_id) {
      parts.push(`
        <div class="chat-inline-card">
          <div class="chat-inline-card-head">
            <strong>${esc(meta.ticket.ticket_id)}</strong>
            <span class="badge badge-blue">${esc(meta.ticket.ticket_status)}</span>
          </div>
          <div class="chat-inline-card-sub">${esc(meta.ticket.subject)}</div>
          <a href="#/support" class="chat-inline-link">Open Support Portal →</a>
        </div>
      `);
    }
    if (Array.isArray(meta.matches) && meta.matches.length > 0) {
      parts.push(
        meta.matches
          .slice(0, 2)
          .map((mt) => {
            const item = mt.foundItem || mt.lostItem || {};
            return `
              <div class="chat-inline-card">
                <div class="chat-inline-card-head">
                  <strong>${esc(item.report_code || '')} — ${esc(item.title || '')}</strong>
                  <span class="badge badge-teal">${esc(mt.matchScore)}% Match</span>
                </div>
                <div class="chat-inline-card-sub">${esc(mt.breakdown?.explanation || '')}</div>
                <a href="#/matches" class="chat-inline-link">Review &amp; Claim Match →</a>
              </div>
            `;
          })
          .join('')
      );
    }
    if (meta.createdReport?.report_code) {
      const code = meta.createdReport.report_code;
      const href = code.startsWith('FD-') ? '#/found' : '#/lost';
      parts.push(`
        <div class="chat-inline-card">
          <div class="chat-inline-card-head">
            <strong>${esc(code)}</strong>
            <span class="badge badge-green">${esc(meta.createdReport.status)}</span>
          </div>
          <div class="chat-inline-card-sub">${esc(meta.createdReport.title)}</div>
          <a href="${href}" class="chat-inline-link">View Report →</a>
        </div>
      `);
    }
    return parts.join('');
  }

  async function initSession(reset = false) {
    chatState.isLoadingHistory = true;
    chatState.error = '';
    render();
    try {
      const endpoint = reset ? '/api/chat/reset' : '/api/chat/session';
      const data = await apiRequest(endpoint, {
        method: 'POST',
        body: reset ? {} : { sessionId: chatState.sessionId },
      });
      chatState.sessionId = data.session.id;
      localStorage.setItem('lf_chat_session_id', chatState.sessionId);
      chatState.activeAgent = data.session.active_agent || 'CustomerIntentAgent';
      chatState.messages = data.messages || [];
      const lastBot = [...chatState.messages].reverse().find((m) => m.role === 'assistant');
      if (lastBot?.quick_replies?.length) {
        chatState.quickReplies = lastBot.quick_replies;
      }
    } catch (err) {
      if (err.status === 403 && !reset) {
        // Session belonged to previous user; start fresh session cleanly
        localStorage.removeItem('lf_chat_session_id');
        chatState.sessionId = '';
        return initSession(true);
      }
      chatState.error = err.message || 'Unable to load chat history.';
    } finally {
      chatState.isLoadingHistory = false;
      render();
      scrollToBottom();
    }
  }

  async function sendMessage(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) {
      chatState.error = 'Please enter a message or click a quick reply.';
      render();
      return;
    }

    chatState.error = '';
    chatState.isTyping = true;
    chatState.messages.push({
      role: 'user',
      content: trimmed,
      created_at: new Date().toISOString(),
    });
    render();
    scrollToBottom();

    try {
      const res = await apiRequest('/api/chat/message', {
        method: 'POST',
        body: {
          sessionId: chatState.sessionId,
          message: trimmed,
        },
      });
      chatState.sessionId = res.sessionId;
      localStorage.setItem('lf_chat_session_id', res.sessionId);
      chatState.activeAgent = res.agentName || 'CustomerIntentAgent';
      chatState.messages.push(res.message);
      chatState.quickReplies = res.quickReplies || [];
    } catch (err) {
      chatState.error = err.message || 'Failed to send message. Please try again.';
    } finally {
      chatState.isTyping = false;
      render();
      scrollToBottom();
    }
  }

  async function escalateToHuman() {
    chatState.error = '';
    chatState.isTyping = true;
    render();
    try {
      const res = await apiRequest('/api/chat/escalate', {
        method: 'POST',
        body: {
          sessionId: chatState.sessionId,
          reason: 'Customer clicked Talk to Human Support button.',
        },
      });
      chatState.activeAgent = res.agentName || 'EscalationAgent';
      chatState.messages.push({
        role: 'assistant',
        content: res.reply,
        agent_name: res.agentName,
        metadata: res.metadata || {},
        created_at: new Date().toISOString(),
      });
      chatState.quickReplies = res.quickReplies || [];
    } catch (err) {
      chatState.error = err.message || 'Could not escalate to human support.';
    } finally {
      chatState.isTyping = false;
      render();
      scrollToBottom();
    }
  }

  function scrollToBottom() {
    requestAnimationFrame(() => {
      const box = rootEl.querySelector('#chatbot-messages');
      if (box) box.scrollTop = box.scrollHeight;
    });
  }

  function render() {
    rootEl.innerHTML = `
      <button class="chatbot-fab" id="chatbot-toggle-btn" aria-label="Open AI Customer Support Chatbot">
        <span class="chatbot-fab-pulse" aria-hidden="true"></span>
        <span>AI Support</span>
      </button>

      ${
        chatState.isOpen
          ? `
        <section class="chatbot-window ${chatState.isExpanded ? 'expanded' : ''}" role="dialog" aria-label="AI Customer Service Chatbot">
          <header class="chatbot-header">
            <div class="chatbot-title-wrap">
              <div class="chatbot-title">
                <span>FindBack AI Support</span>
                <span class="badge badge-teal" style="font-size:0.65rem">${esc(chatState.activeAgent)}</span>
              </div>
              <div class="chatbot-subtitle">
                ${appState.user ? `Signed in as ${esc(appState.user.name)}` : 'Guest mode · Sign in for personal reports'}
              </div>
            </div>
            <div class="chatbot-header-actions">
              <button type="button" class="chatbot-handover-btn" id="chat-human-btn" title="Handover to human support">Human Help</button>
              <button type="button" class="icon-btn" id="chat-expand-btn" title="Expand/Shrink">⤢</button>
              <button type="button" class="icon-btn" id="chat-reset-btn" title="New conversation">↺</button>
              <button type="button" class="icon-btn" id="chat-close-btn" title="Close">✕</button>
            </div>
          </header>

          ${
            chatState.isLoadingHistory
              ? `<div class="chatbot-banner loading">Loading conversation history...</div>`
              : ''
          }

          <div class="chatbot-messages" id="chatbot-messages">
            ${chatState.messages
              .map((m) => {
                const isUser = m.role === 'user';
                const sources = m.metadata?.ragSources || [];
                return `
                  <div class="chat-msg-row ${isUser ? 'user' : 'assistant'}">
                    ${!isUser && m.agent_name ? `<div class="chat-agent-tag">${esc(m.agent_name)}</div>` : ''}
                    <div class="chat-bubble">${formatSimpleMarkdown(m.content)}</div>
                    ${!isUser ? renderRichMetaCards(m) : ''}
                    ${
                      sources.length
                        ? `<div class="chat-source-chips">${sources
                            .map((s) => `<span class="chat-source-chip">Verified Doc: ${esc(s)}</span>`)
                            .join('')}</div>`
                        : ''
                    }
                    <div class="chat-timestamp">${esc(formatTime(m.created_at))}</div>
                  </div>
                `;
              })
              .join('')}

            ${
              chatState.isTyping
                ? `
              <div class="chat-msg-row assistant">
                <div class="typing-indicator">
                  <span class="typing-dots"><span></span><span></span><span></span></span>
                  <span>Checking verified records...</span>
                </div>
              </div>
            `
                : ''
            }
          </div>

          ${
            chatState.error
              ? `<div class="chatbot-banner error">
                  <span>${esc(chatState.error)}</span>
                  <button type="button" class="btn btn-sm btn-secondary" id="chat-dismiss-err">Dismiss</button>
                 </div>`
              : ''
          }

          ${
            chatState.quickReplies?.length
              ? `<div class="quick-replies-bar">
                  ${chatState.quickReplies
                    .map((qr) => `<button type="button" class="quick-reply-btn" data-qr="${esc(qr)}">${esc(qr)}</button>`)
                    .join('')}
                </div>`
              : ''
          }

          <form class="chatbot-composer" id="chatbot-form">
            <input type="text" id="chatbot-input" placeholder="Ask about lost items, matches, pickup, or support..." autocomplete="off" ${
              chatState.isTyping ? 'disabled' : ''
            } />
            <button type="submit" class="chatbot-send-btn" ${chatState.isTyping ? 'disabled' : ''}>Send</button>
          </form>
        </section>
      `
          : ''
      }
    `;

    rootEl.querySelector('#chatbot-toggle-btn')?.addEventListener('click', () => {
      chatState.isOpen = !chatState.isOpen;
      if (chatState.isOpen && chatState.messages.length === 0) {
        initSession(false);
      } else {
        render();
        scrollToBottom();
      }
    });

    rootEl.querySelector('#chat-close-btn')?.addEventListener('click', () => {
      chatState.isOpen = false;
      render();
    });

    rootEl.querySelector('#chat-expand-btn')?.addEventListener('click', () => {
      chatState.isExpanded = !chatState.isExpanded;
      render();
      scrollToBottom();
    });

    rootEl.querySelector('#chat-reset-btn')?.addEventListener('click', () => {
      initSession(true);
    });

    rootEl.querySelector('#chat-human-btn')?.addEventListener('click', () => {
      escalateToHuman();
    });

    rootEl.querySelector('#chat-dismiss-err')?.addEventListener('click', () => {
      chatState.error = '';
      render();
    });

    rootEl.querySelectorAll('.quick-reply-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const text = btn.getAttribute('data-qr');
        if (text === 'Sign In to Escalate') {
          document.getElementById('open-auth-btn')?.click();
          return;
        }
        if (text === 'View Support Portal' || text === 'Open Support Page') {
          window.location.hash = '#/support';
          return;
        }
        sendMessage(text);
      });
    });

    rootEl.querySelector('#chatbot-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = rootEl.querySelector('#chatbot-input');
      if (!input) return;
      const val = input.value;
      input.value = '';
      sendMessage(val);
    });
  }

  subscribeState(() => {
    const nextUserId = appState.user?.id || null;
    if (nextUserId !== lastUserId) {
      lastUserId = nextUserId;
      if (chatState.isOpen) {
        initSession(false);
      } else {
        chatState.messages = [];
        render();
      }
    } else {
      render();
    }
  });

  render();

  return {
    openWithPrompt(promptText) {
      chatState.isOpen = true;
      if (chatState.messages.length === 0) {
        initSession(false).then(() => {
          if (promptText) sendMessage(promptText);
        });
      } else {
        render();
        if (promptText) sendMessage(promptText);
      }
    },
  };
}

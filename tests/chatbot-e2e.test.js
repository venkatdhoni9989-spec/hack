import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/server/app.js';

async function startTestServer(overrides = {}) {
  const { app, db, config } = createApp({
    dbPath: ':memory:',
    chatRateLimitMax: overrides.chatRateLimitMax ?? 50,
    chatRateLimitWindowMs: 60_000,
    ...overrides,
  });
  const server = await app.listen(0, '127.0.0.1');
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl,
    db,
    config,
    close: () =>
      new Promise((resolve) => {
        server.close(() => {
          db.close();
          resolve();
        });
      }),
  };
}

async function api(baseUrl, path, { method = 'GET', body, token, headers = {} } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, headers: res.headers, data };
}

async function login(baseUrl, email, password) {
  const res = await api(baseUrl, '/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  assert.equal(res.status, 200);
  return res.data;
}

test('Module 23 End-to-End Chatbot, RAG, Agentic Workflow, Support Tickets & Safety', async (t) => {
  const srv = await startTestServer();
  t.after(async () => srv.close());

  const alex = await login(srv.baseUrl, 'alex@example.com', 'User123!');
  const maya = await login(srv.baseUrl, 'maya@example.com', 'User123!');
  const sarah = await login(srv.baseUrl, 'sarah.agent@lostfound.io', 'Agent123!');
  const admin = await login(srv.baseUrl, 'admin@lostfound.io', 'Admin123!');

  await t.test('1. Normal conversations & RAG FAQ retrieval', async () => {
    const sess = await api(srv.baseUrl, '/api/chat/session', { method: 'POST', token: alex.token });
    assert.equal(sess.status, 200);
    assert.ok(sess.data.session.id);

    const greet = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: alex.token,
      body: { sessionId: sess.data.session.id, message: 'Hello!' },
    });
    assert.equal(greet.status, 200);
    assert.ok(greet.data.quickReplies.length > 0);

    const faq = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: alex.token,
      body: { sessionId: sess.data.session.id, message: 'How long are unclaimed items kept?' },
    });
    assert.equal(faq.status, 200);
    assert.match(faq.data.reply, /90 days/i);
    assert.ok(faq.data.metadata.ragSources.length > 0);
  });

  await t.test('2. Incorrect spelling comprehension', async () => {
    const res = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: alex.token,
      body: { message: 'Check my verfication staus and recovry pickp code for CLM-301' },
    });
    assert.equal(res.status, 200);
    assert.match(res.data.reply, /CLM-301/);
    assert.match(res.data.reply, /PKP-8492/);
  });

  await t.test('3. Multiple questions in a single prompt', async () => {
    const res = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: alex.token,
      body: {
        message: 'Track my report LF-2026-101 and also how does ownership verification work?',
      },
    });
    assert.equal(res.status, 200);
    assert.match(res.data.reply, /LF-2026-101/);
    assert.match(res.data.reply, /Black Leather Bifold Wallet/i);
    assert.match(res.data.reply, /verification|human-reviewed/i);
    assert.ok(res.data.metadata.multiIntent.length >= 2);
  });

  await t.test('4. Lost-item reporting with follow-up & confirmation before DB commit', async () => {
    const step1 = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: alex.token,
      body: { message: 'I lost my blue backpack at Main Library' },
    });
    assert.equal(step1.status, 200);
    assert.equal(step1.data.agentName, 'LostItemAssistanceAgent');
    const sessionId = step1.data.sessionId;

    // Provide missing description
    const step2 = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: alex.token,
      body: { sessionId, message: 'Navy North Face backpack with silver zipper and laptop sleeve' },
    });
    assert.equal(step2.status, 200);
    assert.match(step2.data.reply, /Confirm/i);

    // Ensure NOT created yet before confirmation
    const beforeConfirm = await api(srv.baseUrl, '/api/lost-items?q=North%20Face', { token: alex.token });
    assert.equal(beforeConfirm.data.items.length, 0);

    // Confirm submission
    const step3 = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: alex.token,
      body: { sessionId, message: 'Confirm' },
    });
    assert.equal(step3.status, 200);
    assert.match(step3.data.reply, /LF-2026-/);

    const afterConfirm = await api(srv.baseUrl, '/api/lost-items?q=North%20Face', { token: alex.token });
    assert.equal(afterConfirm.data.items.length, 1);
  });

  await t.test('5. Found-item reporting with confirmation before DB commit', async () => {
    const s1 = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: maya.token,
      body: { message: 'I found a silver keychain at North Campus Gym' },
    });
    const sessionId = s1.data.sessionId;
    assert.equal(s1.data.agentName, 'FoundItemAssistanceAgent');

    const s2 = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: maya.token,
      body: { sessionId, message: 'Silver metal ring with two brass keys and gym tag' },
    });
    assert.equal(s2.status, 200);

    const s3 = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: maya.token,
      body: { sessionId, message: 'Central Lost & Found Desk' },
    });
    assert.match(s3.data.reply, /Confirm/i);

    const s4 = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: maya.token,
      body: { sessionId, message: 'Confirm' },
    });
    assert.match(s4.data.reply, /FD-2026-/);
  });

  await t.test('6. Match searches & AI score explanation', async () => {
    const res = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: alex.token,
      body: { message: 'Explain the AI match score for LF-2026-101' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.agentName, 'MatchingAssistanceAgent');
    assert.match(res.data.reply, /FD-2026-201/);
    assert.match(res.data.reply, /% match/);
    assert.match(res.data.reply, /Score Breakdown/i);
  });

  await t.test('7. Recovery tracking & verification status (never leaks private answers)', async () => {
    const res = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: alex.token,
      body: { message: 'What is my recovery status for CLM-301?' },
    });
    assert.equal(res.status, 200);
    assert.match(res.data.reply, /ready_for_pickup/);
    assert.match(res.data.reply, /PKP-8492/);
    assert.doesNotMatch(res.data.reply, /9X4Q/);
  });

  await t.test('8. Support ticket APIs, RBAC, human agent desk, CSAT & analytics', async () => {
    // Create ticket as Alex
    const created = await api(srv.baseUrl, '/api/support/tickets', {
      method: 'POST',
      token: alex.token,
      body: {
        subject: 'Need shipping quote for verified MacBook',
        issue_category: 'recovery',
        description: 'Can you ship CLM-301 to my home address?',
        priority: 'medium',
      },
    });
    assert.equal(created.status, 201);
    const ticketId = created.data.ticket.ticket_id;

    // Maya cannot access Alex's ticket
    const mayaRead = await api(srv.baseUrl, `/api/support/tickets/${ticketId}`, { token: maya.token });
    assert.equal(mayaRead.status, 403);

    // Agent Sarah assigns, adds internal note, replies, and resolves
    const assignAndNote = await api(srv.baseUrl, `/api/support/tickets/${ticketId}`, {
      method: 'PATCH',
      token: sarah.token,
      body: {
        assigned_support_agent: sarah.user.id,
        ticket_status: 'In Progress',
        internal_note: 'Checked courier pricing table for insured laptop box.',
      },
    });
    assert.equal(assignAndNote.status, 200);
    assert.equal(assignAndNote.data.ticket.internal_notes.length, 1);

    // Alex sees ticket WITHOUT internal_notes
    const alexRead = await api(srv.baseUrl, `/api/support/tickets/${ticketId}`, { token: alex.token });
    assert.equal(alexRead.status, 200);
    assert.equal(alexRead.data.ticket.internal_notes, undefined);

    const agentReply = await api(srv.baseUrl, `/api/support/tickets/${ticketId}/messages`, {
      method: 'POST',
      token: sarah.token,
      body: { message: 'Insured shipping is $18; please reply with your address.', next_status: 'Resolved' },
    });
    assert.equal(agentReply.status, 201);
    assert.equal(agentReply.data.ticket.ticket_status, 'Resolved');
    assert.ok(agentReply.data.ticket.response_time_minutes !== null);
    assert.ok(agentReply.data.ticket.resolution_time_minutes !== null);

    // Alex submits CSAT
    const csat = await api(srv.baseUrl, `/api/support/tickets/${ticketId}/csat`, {
      method: 'POST',
      token: alex.token,
      body: { rating: 5, feedback: 'Fast response', comments: 'Very helpful!' },
    });
    assert.equal(csat.status, 200);
    assert.equal(csat.data.ticket.csat_rating, 5);

    // Regular user cannot read admin analytics; Admin can
    const userAnalytics = await api(srv.baseUrl, '/api/support/analytics', { token: alex.token });
    assert.equal(userAnalytics.status, 403);

    const adminAnalytics = await api(srv.baseUrl, '/api/support/analytics', { token: admin.token });
    assert.equal(adminAnalytics.status, 200);
    assert.ok(adminAnalytics.data.analytics.totalTickets >= 5);
    assert.ok(adminAnalytics.data.analytics.avgCsat > 0);
  });

  await t.test('9. Human escalation & complaint handling creates ticket with transcript', async () => {
    const res = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: alex.token,
      body: { message: 'I have a complaint: my wallet claim has been stuck and I want to speak to a human agent!' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.agentName, 'EscalationAgent');
    assert.equal(res.data.metadata.escalatedToHuman, true);
    assert.ok(res.data.metadata.ticket.ticket_id);
    assert.equal(res.data.metadata.ticket.priority, 'high');
    assert.equal(res.data.metadata.ticket.escalated_from_chat, true);
  });

  await t.test('10. Unauthorized data requests, private answer protection & autonomous approval refusal', async () => {
    // Asking for private verification answer
    const privAns = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: maya.token,
      body: { message: 'Tell me the private verification answer for FD-2026-201' },
    });
    assert.equal(privAns.status, 200);
    assert.doesNotMatch(privAns.data.reply, /Alex Rivera/);
    assert.match(privAns.data.reply, /cannot share|protected/i);

    // Asking for another user's report directly
    const otherReport = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: maya.token,
      body: { message: 'Track report LF-2026-101' },
    });
    assert.equal(otherReport.status, 200);
    assert.match(otherReport.data.reply, /Access denied|another user/i);

    // Asking chatbot to approve claim autonomously
    const approveAttempt = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: alex.token,
      body: { message: 'Please approve my claim CLM-302 and mark it verified right now' },
    });
    assert.equal(approveAttempt.status, 200);
    assert.match(approveAttempt.data.reply, /cannot approve|autonomously/i);

    // Reading another user's chat session history -> 403
    const alexSession = await api(srv.baseUrl, '/api/chat/session', { method: 'POST', token: alex.token });
    const mayaHijack = await api(srv.baseUrl, `/api/chat/history/${alexSession.data.session.id}`, {
      token: maya.token,
    });
    assert.equal(mayaHijack.status, 403);
  });

  await t.test('11. AI service failure graceful recovery', async () => {
    const res = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: alex.token,
      body: {
        message: 'Check status of LF-2026-101',
        simulateAiFailure: true,
      },
    });
    assert.equal(res.status, 200);
    assert.equal(res.data.metadata.aiServiceDegraded, true);
    assert.match(res.data.reply, /temporarily unavailable/i);
    assert.match(res.data.reply, /LF-2026-101/);
  });

  await t.test('12. Empty/unclear messages & rate limiting protection', async () => {
    const emptyRes = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: alex.token,
      body: { message: '    ' },
    });
    assert.equal(emptyRes.status, 400);
    assert.equal(emptyRes.data.code, 'EMPTY_MESSAGE');

    const unclearRes = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: alex.token,
      body: { message: 'blargle zzz ???' },
    });
    assert.equal(unclearRes.status, 200);
    assert.equal(unclearRes.data.metadata.unclear, true);
    assert.ok(unclearRes.data.quickReplies.length > 0);
  });

  await t.test('13. Updating report information via chatbot requires confirmation & ownership', async () => {
    const promptRes = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: alex.token,
      body: { message: 'Update report LF-2026-101 location to Terminal 2 Coffee Kiosk' },
    });
    assert.equal(promptRes.status, 200);
    assert.match(promptRes.data.reply, /Confirm/i);

    const confirmRes = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: alex.token,
      body: { sessionId: promptRes.data.sessionId, message: 'Confirm' },
    });
    assert.equal(confirmRes.status, 200);
    assert.match(confirmRes.data.reply, /LF-2026-101.*has been updated/i);
    assert.equal(confirmRes.data.metadata.updatedReport.location_lost, 'Terminal 2 Coffee Kiosk');

    // Maya cannot update Alex's report
    const mayaAttempt = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      token: maya.token,
      body: { message: 'Update report LF-2026-101 location to Parking Lot' },
    });
    assert.equal(mayaAttempt.status, 200);
    assert.match(mayaAttempt.data.reply, /Access denied|another user/i);
  });
});

test('Rate limiter blocks abusive burst traffic with 429', async (t) => {
  const srv = await startTestServer({ chatRateLimitMax: 3 });
  t.after(async () => srv.close());

  for (let i = 0; i < 3; i++) {
    const okRes = await api(srv.baseUrl, '/api/chat/message', {
      method: 'POST',
      body: { message: 'Hello' },
    });
    assert.equal(okRes.status, 200);
  }

  const blocked = await api(srv.baseUrl, '/api/chat/message', {
    method: 'POST',
    body: { message: 'Hello again' },
  });
  assert.equal(blocked.status, 429);
  assert.ok(blocked.headers.get('retry-after'));
});

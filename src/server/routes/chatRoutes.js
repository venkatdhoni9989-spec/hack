import { createRateLimiter } from '../middleware/rateLimit.js';
import {
  getOrCreateChatSession,
  getChatHistory,
  processChatMessage,
} from '../agents/orchestrator.js';
import { EscalationAgent } from '../agents/escalationAgent.js';

export function registerChatRoutes(app, db, config) {
  const chatRateLimiter = createRateLimiter({
    maxRequests: config.chatRateLimitMax,
    windowMs: config.chatRateLimitWindowMs,
    keyPrefix: 'chat',
  });

  app.post('/api/chat/session', (req, res) => {
    const requestedId = req.body?.sessionId || req.cookies?.lf_chat_session || '';
    const session = getOrCreateChatSession(db, {
      sessionId: requestedId,
      actor: req.user,
    });
    res.setCookie('lf_chat_session', session.id, { httpOnly: true, sameSite: 'Lax', maxAge: 60 * 60 * 24 * 7 });
    const history = getChatHistory(db, session.id, req.user);
    res.json(history);
  });

  app.get('/api/chat/history/:sessionId', (req, res) => {
    const history = getChatHistory(db, req.params.sessionId, req.user);
    res.json(history);
  });

  app.post('/api/chat/message', chatRateLimiter, async (req, res) => {
    const sessionId = req.body?.sessionId || req.cookies?.lf_chat_session || '';
    const message = req.body?.message;
    const simulateAiFailure =
      req.body?.simulateAiFailure === true || req.headers['x-simulate-ai-failure'] === 'true';

    const result = await processChatMessage({
      db,
      config,
      sessionId,
      actor: req.user,
      rawMessage: message,
      simulateAiFailure,
    });

    res.setCookie('lf_chat_session', result.sessionId, { httpOnly: true, sameSite: 'Lax', maxAge: 60 * 60 * 24 * 7 });
    res.json(result);
  });

  app.post('/api/chat/escalate', chatRateLimiter, (req, res) => {
    const sessionId = req.body?.sessionId || req.cookies?.lf_chat_session || '';
    const session = getOrCreateChatSession(db, { sessionId, actor: req.user });
    const history = getChatHistory(db, session.id, req.user);
    const reason = String(req.body?.reason || 'User requested human customer support handover.');

    const outcome = EscalationAgent.handle({
      db,
      actor: req.user,
      analysis: { rawText: reason, normalizedText: reason },
      sessionId: session.id,
      recentHistory: history.messages,
    });

    db.prepare(
      'INSERT INTO chat_messages (session_id, role, content, agent_name, quick_replies, metadata) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(
      session.id,
      'assistant',
      outcome.reply,
      outcome.agentName,
      JSON.stringify(outcome.quickReplies || []),
      JSON.stringify(outcome.metadata || {})
    );

    res.json({
      sessionId: session.id,
      ...outcome,
    });
  });

  app.post('/api/chat/reset', (req, res) => {
    const session = getOrCreateChatSession(db, { sessionId: '', actor: req.user });
    res.setCookie('lf_chat_session', session.id, { httpOnly: true, sameSite: 'Lax', maxAge: 60 * 60 * 24 * 7 });
    const history = getChatHistory(db, session.id, req.user);
    res.json(history);
  });
}

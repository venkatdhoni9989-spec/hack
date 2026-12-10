import crypto from 'node:crypto';
import { CustomerIntentAgent } from './intentAgent.js';
import { LostItemAssistanceAgent } from './lostItemAgent.js';
import { FoundItemAssistanceAgent } from './foundItemAgent.js';
import { MatchingAssistanceAgent } from './matchingAgent.js';
import { VerificationAssistanceAgent } from './verificationAgent.js';
import { SupportAgent } from './supportAgent.js';
import { EscalationAgent } from './escalationAgent.js';
import { generateWithGemini } from '../services/geminiClient.js';
import { retrieveRagDocuments } from '../services/ragService.js';
import { sanitizeTextInput } from '../middleware/rateLimit.js';

function redactSensitiveLeaks(db, text, actor) {
  let safe = String(text || '');
  // Strip any private verification answers if they ever appeared
  const answers = db
    .prepare("SELECT private_verification_answer FROM found_items WHERE private_verification_answer != ''")
    .all();
  for (const row of answers) {
    const ans = (row.private_verification_answer || '').trim();
    if (ans.length >= 3) {
      const escaped = ans.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      safe = safe.replace(new RegExp(escaped, 'gi'), '[REDACTED]');
    }
  }
  // Strip other users' emails and phones
  const otherUsers = actor
    ? db.prepare('SELECT email, phone FROM users WHERE id != ?').all(actor.id)
    : db.prepare('SELECT email, phone FROM users').all();
  for (const u of otherUsers) {
    if (u.email) {
      safe = safe.replace(new RegExp(u.email.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[PROTECTED]');
    }
    if (u.phone && u.phone.length >= 6) {
      safe = safe.replace(new RegExp(u.phone.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '[PROTECTED]');
    }
  }
  return safe;
}

export function getOrCreateChatSession(db, { sessionId, actor, sessionSecret }) {
  if (sessionId) {
    const existing = db.prepare('SELECT * FROM chat_sessions WHERE id = ?').get(sessionId);
    if (existing) {
      // Enforce session ownership protection
      if (existing.user_id) {
        if (!actor || (actor.id !== existing.user_id && !['agent', 'admin'].includes(actor.role))) {
          const err = new Error('Forbidden: you do not have access to this protected chat session.');
          err.status = 403;
          throw err;
        }
      } else if (actor) {
        // Bind anonymous session to logged-in user
        db.prepare("UPDATE chat_sessions SET user_id = ?, updated_at = datetime('now') WHERE id = ?").run(
          actor.id,
          existing.id
        );
        existing.user_id = actor.id;
      }
      return existing;
    }
  }

  const newId = `chat-${crypto.randomUUID()}`;
  const secretHash = crypto.createHash('sha256').update(sessionSecret || crypto.randomUUID()).digest('hex');
  db.prepare('INSERT INTO chat_sessions (id, user_id, session_secret_hash) VALUES (?, ?, ?)').run(
    newId,
    actor ? actor.id : null,
    secretHash
  );

  // Welcome message
  const welcome =
    'Hello! I am the Lost & Found AI Customer Service Assistant. I can help you report lost or found items, search AI matches, track reports & recovery codes, answer policy questions, or connect you with human support.';
  db.prepare(
    'INSERT INTO chat_messages (session_id, role, content, agent_name, quick_replies, metadata) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(
    newId,
    'assistant',
    welcome,
    'CustomerIntentAgent',
    JSON.stringify(['Report Lost Item', 'Report Found Item', 'Check AI Matches', 'Track My Reports', 'Talk to Human Support']),
    '{}'
  );

  return db.prepare('SELECT * FROM chat_sessions WHERE id = ?').get(newId);
}

export function getChatHistory(db, sessionId, actor) {
  const session = db.prepare('SELECT * FROM chat_sessions WHERE id = ?').get(sessionId);
  if (!session) {
    const err = new Error('Chat session not found.');
    err.status = 404;
    throw err;
  }
  if (session.user_id) {
    if (!actor || (actor.id !== session.user_id && !['agent', 'admin'].includes(actor.role))) {
      const err = new Error('Forbidden: chat history is private to its owner.');
      err.status = 403;
      throw err;
    }
  }

  const messages = db
    .prepare('SELECT * FROM chat_messages WHERE session_id = ? ORDER BY id ASC')
    .all(sessionId)
    .map((m) => ({
      id: m.id,
      session_id: m.session_id,
      role: m.role,
      content: m.content,
      agent_name: m.agent_name,
      quick_replies: JSON.parse(m.quick_replies || '[]'),
      metadata: JSON.parse(m.metadata || '{}'),
      created_at: m.created_at,
    }));

  return {
    session: {
      id: session.id,
      user_id: session.user_id,
      active_agent: session.active_agent,
      has_pending_action: Boolean(session.pending_action),
    },
    messages,
  };
}

function dispatchSingleIntent({ db, actor, analysis, intent, session, sessionContext, recentHistory }) {
  switch (intent) {
    case 'unauthorized_data_request':
      return {
        agentName: 'VerificationAssistanceAgent',
        reply:
          'I cannot share private ownership verification answers, contact details (emails or phone numbers), or another user’s private reports or support tickets. I can only access records that belong to your signed-in account or public non-sensitive item listings.',
        metadata: { securityBlocked: true },
        quickReplies: ['Show My Reports', 'How Privacy Works', 'Talk to Human Support'],
      };
    case 'autonomous_approval_request':
      return VerificationAssistanceAgent.handle({ db, actor, analysis, intent });
    case 'escalation':
      return EscalationAgent.handle({ db, actor, analysis, sessionId: session.id, recentHistory });
    case 'report_lost':
      return LostItemAssistanceAgent.handle({ db, actor, analysis, sessionContext });
    case 'report_found':
      return FoundItemAssistanceAgent.handle({ db, actor, analysis, sessionContext });
    case 'update_report':
      return SupportAgent.handleUpdateReport({ db, actor, analysis, sessionContext });
    case 'matching':
      return MatchingAssistanceAgent.handle({ db, actor, analysis });
    case 'tracking':
      return SupportAgent.handleTracking({ db, actor, analysis });
    case 'verification':
    case 'recovery':
      return VerificationAssistanceAgent.handle({ db, actor, analysis, intent });
    case 'support_ticket':
      return SupportAgent.handleSupportTicket({ db, actor, analysis, sessionContext });
    case 'faq':
      return SupportAgent.handleFaq({ db, analysis });
    case 'greeting':
      return {
        agentName: 'CustomerIntentAgent',
        reply:
          'Hello! How can I assist you today? You can ask me to report a lost or found item, search AI matches, check verification/recovery status, update a report, or open a support ticket.',
        quickReplies: ['Report Lost Item', 'Report Found Item', 'Check AI Matches', 'Track My Reports', 'Talk to Human Support'],
      };
    default: {
      // Try RAG fallback before declaring unclear
      const rag = retrieveRagDocuments(db, analysis.normalizedText, 1);
      if (rag.length > 0 && rag[0].relevanceScore >= 3.0) {
        return {
          agentName: 'SupportAgent',
          reply: `**${rag[0].title}**\n${rag[0].content}`,
          metadata: { ragSources: [rag[0].title] },
          quickReplies: ['Report Lost Item', 'Check AI Matches', 'Talk to Human Support'],
        };
      }
      return {
        agentName: 'CustomerIntentAgent',
        reply:
          'I’m not completely sure what you need from that message. Could you rephrase or pick one of the options below (for example: reporting a lost/found item, checking matches, tracking a report like `LF-2026-101`, or talking to human support)?',
        metadata: { unclear: true },
        quickReplies: ['Report Lost Item', 'Search Found Items', 'Track My Reports', 'Talk to Human Support'],
      };
    }
  }
}

export async function processChatMessage({
  db,
  config,
  sessionId,
  actor,
  rawMessage,
  simulateAiFailure = false,
}) {
  const cleanMessage = sanitizeTextInput(rawMessage, 1500);
  if (!cleanMessage) {
    const err = new Error('Message cannot be empty. Please type a question or select a quick reply.');
    err.status = 400;
    err.code = 'EMPTY_MESSAGE';
    throw err;
  }

  const session = getOrCreateChatSession(db, { sessionId, actor });
  const sessionContext = JSON.parse(session.context_memory || '{}');
  const pendingAction = session.pending_action ? JSON.parse(session.pending_action) : null;

  const recentHistory = db
    .prepare('SELECT role, content, agent_name, created_at FROM chat_messages WHERE session_id = ? ORDER BY id DESC LIMIT 10')
    .all(session.id)
    .reverse();

  // Save user message first
  db.prepare('INSERT INTO chat_messages (session_id, role, content, agent_name) VALUES (?, ?, ?, ?)').run(
    session.id,
    'user',
    cleanMessage,
    'User'
  );

  const analysis = CustomerIntentAgent.analyze(cleanMessage, sessionContext);

  let outcome;
  let nextPendingAction = pendingAction;
  let nextContext = { ...sessionContext };

  // Handle pending confirmation actions first
  if (pendingAction && analysis.isConfirm) {
    if (pendingAction.type === 'createLostReport') {
      outcome = LostItemAssistanceAgent.executeConfirmed({ db, actor, payload: pendingAction.payload });
    } else if (pendingAction.type === 'createFoundReport') {
      outcome = FoundItemAssistanceAgent.executeConfirmed({ db, actor, payload: pendingAction.payload });
    } else if (pendingAction.type === 'updateReportInfo') {
      outcome = SupportAgent.executeConfirmedUpdate({ db, actor, payload: pendingAction.payload });
    } else if (pendingAction.type === 'createSupportTicket') {
      outcome = SupportAgent.executeConfirmedTicket({ db, actor, payload: pendingAction.payload });
    }
    nextPendingAction = null;
  } else if ((pendingAction || sessionContext.activeFlow) && analysis.isCancel) {
    nextPendingAction = null;
    nextContext = { ...nextContext, activeFlow: null, lostDraft: null, foundDraft: null, ticketDraft: null, updateTargetCode: null };
    outcome = {
      agentName: 'CustomerIntentAgent',
      reply: 'No problem — I have cancelled that action and nothing was submitted. How else can I help you?',
      quickReplies: ['Search Found Items', 'Track My Reports', 'Talk to Human Support'],
    };
  } else {
    // New intent overrides stale pending action if user pivoted
    if (pendingAction && analysis.intents.length > 0) {
      nextPendingAction = null;
    }

    const rawIntents = analysis.intents.length > 0 ? analysis.intents : [analysis.primaryIntent];
    let intentsToRun = rawIntents;
    if (rawIntents.includes('unauthorized_data_request')) {
      intentsToRun = ['unauthorized_data_request'];
    } else if (rawIntents.includes('autonomous_approval_request')) {
      intentsToRun = ['autonomous_approval_request'];
    } else if (rawIntents.includes('escalation')) {
      intentsToRun = ['escalation'];
    }

    if (intentsToRun.length === 1) {
      outcome = dispatchSingleIntent({
        db,
        actor,
        analysis,
        intent: intentsToRun[0],
        session,
        sessionContext: nextContext,
        recentHistory,
      });
    } else {
      // Multi-question / multi-intent execution
      const subResults = intentsToRun.slice(0, 3).map((intent) =>
        dispatchSingleIntent({
          db,
          actor,
          analysis,
          intent,
          session,
          sessionContext: nextContext,
          recentHistory,
        })
      );
      const mergedQuickReplies = [...new Set(subResults.flatMap((r) => r.quickReplies || []))].slice(0, 5);
      const mergedMeta = subResults.reduce((acc, r) => ({ ...acc, ...(r.metadata || {}) }), {
        multiIntent: intentsToRun,
      });
      outcome = {
        agentName: subResults.map((r) => r.agentName).filter((v, i, a) => a.indexOf(v) === i).join(' + '),
        reply: subResults.map((r) => r.reply).join('\n\n---\n\n'),
        metadata: mergedMeta,
        quickReplies: mergedQuickReplies,
      };
    }

    if (outcome.pendingAction !== undefined) {
      nextPendingAction = outcome.pendingAction;
    }
    if (outcome.contextUpdates) {
      nextContext = { ...nextContext, ...outcome.contextUpdates };
    }
  }

  let finalReply = outcome.reply;
  const metadata = { ...(outcome.metadata || {}), detectedIntents: analysis.intents };

  // Optional Gemini LLM natural-language synthesis (or explicit AI failure handling test)
  const shouldInvokeGemini = Boolean(config.geminiApiKey) || Boolean(simulateAiFailure) || Boolean(config.forceAiFailure);
  if (shouldInvokeGemini && !metadata.securityBlocked) {
    const ragDocs = retrieveRagDocuments(db, analysis.normalizedText, 2);
    const systemPrompt = [
      'You are the Lost & Found AI Customer Service Assistant.',
      'Rules: Be concise and helpful. ONLY state facts present in the Verified Tool Output and Verified Knowledge below.',
      'NEVER invent report statuses, match scores, pickup codes, or policies. NEVER reveal private verification answers or user contact info. NEVER approve claims autonomously.',
      `Active Agent: ${outcome.agentName}`,
      `Verified Knowledge: ${JSON.stringify(ragDocs)}`,
      `Verified Tool Output: ${outcome.reply}`,
    ].join('\n');

    const geminiRes = await generateWithGemini({
      config,
      systemPrompt,
      userPrompt: cleanMessage,
      history: recentHistory,
      simulateFailure: simulateAiFailure,
    });

    if (geminiRes.ok) {
      finalReply = geminiRes.text;
      metadata.aiProvider = config.geminiModel;
    } else if (geminiRes.unavailable) {
      metadata.aiServiceDegraded = true;
      metadata.aiError = geminiRes.error;
      finalReply =
        `Our AI language service is temporarily unavailable (${geminiRes.error}), so here is the verified response directly from our system:\n\n` +
        outcome.reply;
      if (!outcome.quickReplies?.includes('Talk to Human Support')) {
        outcome.quickReplies = [...(outcome.quickReplies || []), 'Talk to Human Support'].slice(0, 5);
      }
    }
  }

  // Final safety redaction pass
  finalReply = redactSensitiveLeaks(db, finalReply, actor);

  const quickReplies = (outcome.quickReplies || ['Report Lost Item', 'Check AI Matches', 'Talk to Human Support']).slice(0, 5);

  // Persist session state & assistant message
  db.prepare(
    `UPDATE chat_sessions
     SET active_agent = ?, pending_action = ?, context_memory = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(
    outcome.agentName,
    nextPendingAction ? JSON.stringify(nextPendingAction) : null,
    JSON.stringify(nextContext),
    session.id
  );

  const insertMsg = db
    .prepare(
      'INSERT INTO chat_messages (session_id, role, content, agent_name, quick_replies, metadata) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(session.id, 'assistant', finalReply, outcome.agentName, JSON.stringify(quickReplies), JSON.stringify(metadata));

  const savedAssistant = db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(insertMsg.lastInsertRowid);

  return {
    sessionId: session.id,
    agentName: outcome.agentName,
    reply: finalReply,
    quickReplies,
    metadata,
    message: {
      id: savedAssistant.id,
      session_id: savedAssistant.session_id,
      role: savedAssistant.role,
      content: savedAssistant.content,
      agent_name: savedAssistant.agent_name,
      quick_replies: quickReplies,
      metadata,
      created_at: savedAssistant.created_at,
    },
  };
}

import { createSupportTicket } from '../services/chatbotTools.js';
import { retrieveRagDocuments } from '../services/ragService.js';

export const EscalationAgent = {
  name: 'EscalationAgent',
  handle({ db, actor, analysis, sessionId, recentHistory = [] }) {
    const isComplaint = /\b(complaint|dispute|damaged|stolen|unfair|angry|frustrated|wrongly|missing item)\b/i.test(
      analysis.normalizedText
    );
    const ragDocs = retrieveRagDocuments(db, 'complaint dispute human escalation', 1);

    if (!actor) {
      return {
        agentName: this.name,
        reply:
          'I understand you would like human customer support assistance' +
          (isComplaint ? ' regarding your concern' : '') +
          '. Please **sign in** so I can open a prioritized support ticket and transfer your conversation transcript directly to a human support agent.',
        metadata: {
          escalatedToHuman: true,
          ragSources: ragDocs.map((d) => d.title),
        },
        requiresAuth: true,
        quickReplies: ['Sign In to Escalate', 'FAQ: Complaints Policy'],
      };
    }

    const transcriptHistory = [
      ...recentHistory.slice(-6).map((m, idx) => ({
        id: `chat-${idx}-${Date.now()}`,
        senderId: m.role === 'user' ? actor.id : 0,
        senderName: m.role === 'user' ? actor.name : m.agent_name || 'AI Chatbot',
        senderRole: m.role === 'user' ? 'user' : 'assistant',
        message: m.content,
        timestamp: m.created_at || new Date().toISOString(),
      })),
      {
        id: `chat-escalate-${Date.now()}`,
        senderId: actor.id,
        senderName: actor.name,
        senderRole: 'user',
        message: analysis.rawText,
        timestamp: new Date().toISOString(),
      },
    ];

    const res = createSupportTicket(db, actor, {
      subject: isComplaint
        ? `Customer Complaint / Dispute: ${analysis.rawText.slice(0, 70)}`
        : `Human Support Handover: ${analysis.rawText.slice(0, 70)}`,
      description: analysis.rawText,
      issue_category: isComplaint ? 'complaint' : 'other',
      priority: isComplaint ? 'high' : 'medium',
      escalated_from_chat: true,
      chat_session_id: sessionId,
      initial_history: transcriptHistory,
    });

    if (!res.ok) {
      return {
        agentName: this.name,
        reply: `I tried to escalate this to our human team, but encountered an error: ${res.error}`,
        quickReplies: ['Try Again', 'Open Support Page'],
      };
    }

    return {
      agentName: this.name,
      reply:
        (isComplaint
          ? 'I am sorry to hear about this issue and have escalated it immediately to our human support team. '
          : 'I have connected you with our human customer support team. ') +
        `Support Ticket **${res.ticket.ticket_id}** (Priority: **${res.ticket.priority}**, Status: **${res.ticket.ticket_status}**) has been created with your conversation history attached. A human agent will review and reply shortly.`,
      metadata: {
        escalatedToHuman: true,
        ticket: res.ticket,
        ragSources: ragDocs.map((d) => d.title),
      },
      quickReplies: [`Track ${res.ticket.ticket_id}`, 'View Support Portal'],
    };
  },
};

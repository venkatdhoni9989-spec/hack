import {
  getReportStatus,
  updateReportInfo,
  createSupportTicket,
  getSupportTicketStatus,
} from '../services/chatbotTools.js';
import { retrieveRagDocuments } from '../services/ragService.js';

export const SupportAgent = {
  name: 'SupportAgent',
  handleTracking({ db, actor, analysis }) {
    if (!actor) {
      return {
        agentName: this.name,
        reply: 'Please **sign in** so I can securely look up your lost-item reports and found-item submissions.',
        quickReplies: ['Search Found Items', 'FAQ: How to Report Lost Item'],
        requiresAuth: true,
      };
    }

    const res = getReportStatus(db, actor, { reportCode: analysis.entities.reportCode });
    if (!res.ok) {
      return {
        agentName: this.name,
        reply: res.error,
        quickReplies: ['Show All My Reports', 'Talk to Human Support'],
      };
    }

    if (res.report) {
      const r = res.report;
      const loc = r.location_lost || r.location_found;
      const dt = r.date_lost || r.date_found;
      return {
        agentName: this.name,
        reply:
          `**${r.report_code}** — ${r.title} (${r.category})\n` +
          `• **Type:** ${res.reportType === 'lost' ? 'Lost Item Report' : 'Found Item Submission'}\n` +
          `• **Status:** **${r.status}**\n` +
          `• **Location:** ${loc} | **Date:** ${dt}\n` +
          `• **Description:** ${r.description}`,
        metadata: { report: r },
        quickReplies:
          res.reportType === 'lost'
            ? [`Find matches for ${r.report_code}`, `Update ${r.report_code}`, 'Check Verification Status']
            : ['Check My Reports', 'Talk to Human Support'],
      };
    }

    const lostLines = res.lostReports.map((l) => `• **${l.report_code}** — ${l.title} (**${l.status}**)`);
    const foundLines = res.foundSubmissions.map((f) => `• **${f.report_code}** — ${f.title} (**${f.status}**)`);
    const parts = [];
    if (lostLines.length) parts.push(`**Your Lost Reports:**\n${lostLines.join('\n')}`);
    if (foundLines.length) parts.push(`**Your Found Submissions:**\n${foundLines.join('\n')}`);

    return {
      agentName: this.name,
      reply: parts.length ? parts.join('\n\n') : 'You have no lost or found reports yet. Would you like to create one?',
      quickReplies: ['Report Lost Item', 'Report Found Item', 'Check AI Matches'],
    };
  },

  handleUpdateReport({ db, actor, analysis, sessionContext }) {
    if (!actor) {
      return {
        agentName: this.name,
        reply: 'Please **sign in** to update one of your reports.',
        requiresAuth: true,
      };
    }

    const reportCode = analysis.entities.reportCode || sessionContext.updateTargetCode || '';
    if (!reportCode) {
      return {
        agentName: this.name,
        reply: 'Which report would you like to update? Please provide the report code (for example, **LF-2026-101**).',
        contextUpdates: { activeFlow: 'update_report' },
        quickReplies: ['Show My Reports', 'Cancel'],
      };
    }

    const check = getReportStatus(db, actor, { reportCode });
    if (!check.ok) {
      return {
        agentName: this.name,
        reply: check.error,
        contextUpdates: { activeFlow: null, updateTargetCode: null },
      };
    }

    const updates = {};
    const isFoundReport = check.reportType === 'found';
    if (/\bclose\b|\bcancel\b|\bfound it\b|\breturned\b/i.test(analysis.normalizedText)) {
      updates.status = 'closed';
    }
    const locUpdate = analysis.normalizedText.match(/\blocation\s+(?:to|is)\s+([^,.!?]+)/i);
    if (locUpdate && locUpdate[1]) {
      updates[isFoundReport ? 'location_found' : 'location_lost'] = locUpdate[1].trim();
    } else if (analysis.entities.location) {
      updates[isFoundReport ? 'location_found' : 'location_lost'] = analysis.entities.location;
    }

    const descMatch = analysis.normalizedText.match(/\b(?:description|note|detail|add)\s*[:\-]?\s*(.+)$/i);
    if (descMatch && descMatch[1] && !updates.status) {
      updates.description = `${check.report.description} | Update: ${descMatch[1].trim()}`;
    } else if (!updates.status && !updates.location_lost && !updates.location_found && sessionContext.updateTargetCode) {
      updates.description = `${check.report.description} | Update: ${analysis.normalizedText.trim()}`;
    }

    if (Object.keys(updates).length === 0) {
      return {
        agentName: this.name,
        reply: `What would you like to update on **${reportCode}** (for example, a new location, extra description details, or closing the report)?`,
        contextUpdates: { activeFlow: 'update_report', updateTargetCode: reportCode },
        quickReplies: [`Close report ${reportCode}`, 'Cancel'],
      };
    }

    return {
      agentName: this.name,
      reply:
        `Please confirm these updates to **${reportCode}**:\n` +
        Object.entries(updates)
          .map(([k, v]) => `• **${k}:** ${v}`)
          .join('\n') +
        `\n\nReply **Confirm** to save changes, or **Cancel** to keep it unchanged.`,
      pendingAction: {
        type: 'updateReportInfo',
        payload: { reportCode, updates },
      },
      contextUpdates: { activeFlow: null, updateTargetCode: null },
      quickReplies: ['Confirm', 'Cancel'],
    };
  },

  executeConfirmedUpdate({ db, actor, payload }) {
    const res = updateReportInfo(db, actor, payload);
    if (!res.ok) {
      return { agentName: this.name, reply: `Unable to update report: ${res.error}` };
    }
    return {
      agentName: this.name,
      reply: `Report **${res.report.report_code}** has been updated (Status: **${res.report.status}**).`,
      metadata: { updatedReport: res.report },
      quickReplies: [`Track ${res.report.report_code}`, 'Check AI Matches'],
    };
  },

  handleSupportTicket({ db, actor, analysis, sessionContext }) {
    if (!actor) {
      return {
        agentName: this.name,
        reply: 'Please **sign in** to create or track a customer support ticket.',
        requiresAuth: true,
        quickReplies: ['FAQ: Support Hours & SLA'],
      };
    }

    const ticketId = analysis.entities.ticketIds[0];
    const wantsCreate = /\b(create|open|submit|file|new|make|raise)\b/i.test(analysis.normalizedText);

    if (ticketId || (!wantsCreate && /\b(status|track|check|my ticket|tickets)\b/i.test(analysis.normalizedText))) {
      const res = getSupportTicketStatus(db, actor, { ticketId });
      if (!res.ok) {
        return { agentName: this.name, reply: res.error, quickReplies: ['Create Support Ticket', 'Show My Tickets'] };
      }
      if (res.ticket) {
        const t = res.ticket;
        return {
          agentName: this.name,
          reply:
            `Support Ticket **${t.ticket_id}**: **${t.subject}**\n` +
            `• **Status:** **${t.ticket_status}** | **Priority:** ${t.priority} | **Category:** ${t.issue_category}\n` +
            `• **Assigned Agent:** ${t.assigned_agent_name || 'Pending assignment'}\n` +
            `• **Messages:** ${t.conversation_history.length}` +
            (['Resolved', 'Closed'].includes(t.ticket_status) && !t.csat_rating
              ? '\n\nThis ticket is resolved — you can rate your experience on the Support Portal page!'
              : ''),
          metadata: { ticket: t },
          quickReplies: ['Talk to Human Support', 'Show All My Tickets'],
        };
      }
      const list = res.tickets.map((t) => `• **${t.ticket_id}** — ${t.subject} (**${t.ticket_status}**, ${t.priority})`);
      return {
        agentName: this.name,
        reply: list.length
          ? `Here are your recent support tickets:\n${list.join('\n')}`
          : 'You do not have any support tickets yet. Would you like to create one?',
        quickReplies: ['Create Support Ticket', 'Talk to Human Support'],
      };
    }

    // Creating a new support ticket via slot filling + confirmation
    const draft = { ...(sessionContext.ticketDraft || {}) };
    if (!draft.subject && analysis.normalizedText.length > 18 && !/^(create|open|new)\s+(a\s+)?support\s+ticket$/i.test(analysis.normalizedText.trim())) {
      draft.subject = analysis.normalizedText.slice(0, 100);
      draft.description = analysis.normalizedText;
    }
    if (!draft.subject) {
      return {
        agentName: this.name,
        reply: 'I can open a support ticket for you. Please briefly describe your issue or question:',
        contextUpdates: { activeFlow: 'support_ticket', ticketDraft: draft },
        quickReplies: ['Item pickup inquiry', 'Verification help', 'Report issue', 'Cancel'],
      };
    }

    const payload = {
      subject: draft.subject,
      description: draft.description || draft.subject,
      issue_category: analysis.entities.reportCode?.startsWith('LF')
        ? 'lost_report'
        : analysis.entities.claimCodes.length
          ? 'verification'
          : 'other',
      priority: 'medium',
    };

    return {
      agentName: this.name,
      reply:
        `Please confirm creating this **Support Ticket**:\n` +
        `• **Subject:** ${payload.subject}\n` +
        `• **Category:** ${payload.issue_category}\n` +
        `• **Priority:** ${payload.priority}\n\n` +
        `Reply **Confirm** to submit, or **Cancel** to abort.`,
      pendingAction: { type: 'createSupportTicket', payload },
      contextUpdates: { activeFlow: null, ticketDraft: null },
      quickReplies: ['Confirm', 'Cancel'],
    };
  },

  executeConfirmedTicket({ db, actor, payload }) {
    const res = createSupportTicket(db, actor, payload);
    if (!res.ok) {
      return { agentName: this.name, reply: `Unable to create ticket: ${res.error}` };
    }
    return {
      agentName: this.name,
      reply: `Support ticket **${res.ticket.ticket_id}** has been created with status **${res.ticket.ticket_status}**. You can track replies on the Support page or right here in chat.`,
      metadata: { ticket: res.ticket },
      quickReplies: [`Track ${res.ticket.ticket_id}`, 'Talk to Human Support'],
    };
  },

  handleFaq({ db, analysis }) {
    const docs = retrieveRagDocuments(db, analysis.normalizedText, 2);
    if (!docs.length) {
      return {
        agentName: this.name,
        reply:
          'I want to make sure I give you accurate platform information. Could you clarify what you need help with (reporting an item, checking AI matches, verification, recovery pickup, or support tickets)?',
        quickReplies: ['Report Lost Item', 'How AI Matching Works', 'Recovery Procedures', 'Talk to Human Support'],
      };
    }
    const text = docs.map((d) => `**${d.title}**\n${d.content}`).join('\n\n');
    return {
      agentName: this.name,
      reply: text,
      metadata: { ragSources: docs.map((d) => d.title) },
      quickReplies: ['Report Lost Item', 'Check AI Matches', 'Talk to Human Support'],
    };
  },
};

import { createLostReport, findPotentialMatches } from '../services/chatbotTools.js';

function mergeLostDraft(draft = {}, analysis) {
  const { normalizedText, entities } = analysis;
  const next = { ...draft };

  if (entities.category && !next.category) next.category = entities.category;
  if (entities.color && !next.color) next.color = entities.color[0].toUpperCase() + entities.color.slice(1);
  if (entities.brand && !next.brand) next.brand = entities.brand[0].toUpperCase() + entities.brand.slice(1);
  if (entities.location && !next.location_lost) next.location_lost = entities.location;
  if (entities.date && !next.date_lost) next.date_lost = entities.date;

  // Try extracting title from "lost my X" or direct short answer during slot filling
  if (!next.title) {
    const lostPhrase = normalizedText.match(/\b(?:lost|misplaced|dropped)\s+(?:my|a|an)?\s*([a-zA-Z0-9\s'-]{2,50}?)(?=\s+(?:at|near|in|on|yesterday|today|$))/i);
    if (lostPhrase) {
      next.title = lostPhrase[1].trim();
    } else if (draft._expecting === 'title') {
      next.title = normalizedText.trim().slice(0, 100);
    } else if (entities.color || entities.brand || entities.category) {
      const parts = [next.color, next.brand, entities.category === 'Wallet/ID' ? 'Wallet' : entities.category].filter(Boolean);
      if (parts.length) next.title = parts.join(' ');
    }
  }

  if (!next.location_lost && draft._expecting === 'location_lost') {
    next.location_lost = normalizedText.trim().slice(0, 140);
  }

  if (!next.description && draft._expecting === 'description') {
    next.description = normalizedText.trim().slice(0, 500);
  } else if (!next.description && normalizedText.length > 15 && next.title && next.location_lost) {
    next.description = normalizedText.trim().slice(0, 500);
  }

  if (!next.date_lost) {
    next.date_lost = new Date().toISOString().slice(0, 10);
  }

  return next;
}

export const LostItemAssistanceAgent = {
  name: 'LostItemAssistanceAgent',
  handle({ db, actor, analysis, sessionContext }) {
    if (!actor) {
      return {
        agentName: this.name,
        reply:
          'I can help you submit a lost-item report and immediately search for AI matches. Please **sign in** first so the report is securely linked to your account.',
        quickReplies: ['Search Found Items', 'How do I report a lost item?', 'Talk to Human Support'],
        requiresAuth: true,
      };
    }

    const draft = mergeLostDraft(sessionContext.lostDraft || {}, analysis);
    const missing = [];
    if (!draft.title) missing.push('title');
    if (!draft.location_lost) missing.push('location_lost');
    if (!draft.description) missing.push('description');

    if (missing.length > 0) {
      const nextExpect = missing[0];
      draft._expecting = nextExpect;
      const prompts = {
        title: 'What item did you lose (for example, "Black Leather Wallet" or "Silver MacBook Pro")?',
        location_lost: `Got it (${draft.title}). Where did you last see or lose it?`,
        description: `Thanks! Please share a brief description of your **${draft.title}** (any distinctive details, contents, or brand/color) so our AI matcher can check found items accurately.`,
      };
      return {
        agentName: this.name,
        reply: prompts[nextExpect],
        contextUpdates: {
          activeFlow: 'report_lost',
          lostDraft: draft,
        },
        quickReplies:
          nextExpect === 'location_lost'
            ? ['Terminal 2 Gate B12', 'Main Library Floor 3', 'Student Union Cafe', 'Cancel']
            : ['Cancel'],
      };
    }

    // All required fields collected -> ask for explicit confirmation before writing to DB!
    const payload = {
      title: draft.title,
      category: draft.category || 'Other',
      description: draft.description,
      color: draft.color || '',
      brand: draft.brand || '',
      location_lost: draft.location_lost,
      date_lost: draft.date_lost,
    };

    return {
      agentName: this.name,
      reply:
        `Please confirm these details before I submit your **Lost Item Report**:\n` +
        `• **Item:** ${payload.title}\n` +
        `• **Category:** ${payload.category}\n` +
        `• **Location Lost:** ${payload.location_lost}\n` +
        `• **Date Lost:** ${payload.date_lost}\n` +
        `• **Description:** ${payload.description}\n\n` +
        `Reply **Confirm** to submit this report, or **Cancel** to discard.`,
      pendingAction: {
        type: 'createLostReport',
        payload,
      },
      contextUpdates: {
        activeFlow: null,
        lostDraft: null,
      },
      metadata: {
        confirmationCard: {
          actionLabel: 'Confirm & Submit Lost Report',
          summary: payload,
        },
      },
      quickReplies: ['Confirm', 'Cancel'],
    };
  },

  executeConfirmed({ db, actor, payload }) {
    const res = createLostReport(db, actor, payload);
    if (!res.ok) {
      return {
        agentName: this.name,
        reply: `Unable to submit your lost report: ${res.error}`,
        quickReplies: ['Try Again', 'Talk to Human Support'],
      };
    }

    const matchInfo = findPotentialMatches(db, actor, { reportCode: res.item.report_code });
    const matches = matchInfo.ok ? matchInfo.matches : [];
    const matchText =
      matches.length > 0
        ? `\n\nGood news! Our AI matcher already found **${matches.length}** potential match(es):\n` +
          matches
            .slice(0, 2)
            .map(
              (m) =>
                `• **${m.foundItem.report_code}** — ${m.foundItem.title} (**${m.matchScore}%** match; ${m.breakdown.explanation})`
            )
            .join('\n')
        : '\n\nNo immediate matches were found yet, but our system will automatically notify you as new found items are logged.';

    return {
      agentName: this.name,
      reply: `Your lost-item report **${res.item.report_code}** (${res.item.title}) has been submitted and saved.${matchText}`,
      metadata: {
        createdReport: res.item,
        matches: matches.slice(0, 3),
      },
      quickReplies: [`Track ${res.item.report_code}`, 'Check AI Matches', 'Create Support Ticket'],
    };
  },
};

import { createFoundReport } from '../services/chatbotTools.js';

function mergeFoundDraft(draft = {}, analysis) {
  const { normalizedText, entities } = analysis;
  const next = { ...draft };

  if (entities.category && !next.category) next.category = entities.category;
  if (entities.color && !next.color) next.color = entities.color[0].toUpperCase() + entities.color.slice(1);
  if (entities.brand && !next.brand) next.brand = entities.brand[0].toUpperCase() + entities.brand.slice(1);
  if (entities.location && !next.location_found) next.location_found = entities.location;
  if (entities.date && !next.date_found) next.date_found = entities.date;

  if (!next.title) {
    const foundPhrase = normalizedText.match(/\b(?:found|picked up)\s+(?:a|an|the)?\s*([a-zA-Z0-9\s'-]{2,50}?)(?=\s+(?:at|near|in|on|yesterday|today|$))/i);
    if (foundPhrase) {
      next.title = foundPhrase[1].trim();
    } else if (draft._expecting === 'title') {
      next.title = normalizedText.trim().slice(0, 100);
    }
  }

  if (!next.location_found && draft._expecting === 'location_found') {
    next.location_found = normalizedText.trim().slice(0, 140);
  }
  if (!next.custody_location && draft._expecting === 'custody_location') {
    next.custody_location = normalizedText.trim().slice(0, 140);
  }
  if (!next.description && draft._expecting === 'description') {
    next.description = normalizedText.trim().slice(0, 500);
  } else if (!next.description && normalizedText.length > 15 && next.title && next.location_found) {
    next.description = normalizedText.trim().slice(0, 500);
  }

  if (!next.date_found) {
    next.date_found = new Date().toISOString().slice(0, 10);
  }
  return next;
}

export const FoundItemAssistanceAgent = {
  name: 'FoundItemAssistanceAgent',
  handle({ actor, analysis, sessionContext }) {
    if (!actor) {
      return {
        agentName: this.name,
        reply:
          'Thank you for turning in a found item! Please **sign in** first so we can record your found-item submission securely.',
        quickReplies: ['How to Report Found Item', 'Talk to Human Support'],
        requiresAuth: true,
      };
    }

    const draft = mergeFoundDraft(sessionContext.foundDraft || {}, analysis);
    const missing = [];
    if (!draft.title) missing.push('title');
    if (!draft.location_found) missing.push('location_found');
    if (!draft.description) missing.push('description');
    if (!draft.custody_location) missing.push('custody_location');

    if (missing.length > 0) {
      const nextExpect = missing[0];
      draft._expecting = nextExpect;
      const prompts = {
        title: 'What item did you find (for example, "Blue Water Bottle" or "Silver Keys")?',
        location_found: `Where did you find the **${draft.title}**?`,
        description: `Please briefly describe the **${draft.title}** (visible color, brand, or condition) — do not share private contents publicly.`,
        custody_location: 'Where is the item currently being held (for example, "Central Lost & Found Desk" or "Library Front Desk")?',
      };
      return {
        agentName: this.name,
        reply: prompts[nextExpect],
        contextUpdates: {
          activeFlow: 'report_found',
          foundDraft: draft,
        },
        quickReplies:
          nextExpect === 'custody_location'
            ? ['Central Lost & Found Desk', 'Terminal 2 Security Desk', 'Student Union Info Desk', 'Cancel']
            : ['Cancel'],
      };
    }

    const payload = {
      title: draft.title,
      category: draft.category || 'Other',
      description: draft.description,
      color: draft.color || '',
      brand: draft.brand || '',
      location_found: draft.location_found,
      date_found: draft.date_found,
      custody_location: draft.custody_location,
    };

    return {
      agentName: this.name,
      reply:
        `Please confirm these details before I submit your **Found Item Submission**:\n` +
        `• **Item:** ${payload.title}\n` +
        `• **Category:** ${payload.category}\n` +
        `• **Location Found:** ${payload.location_found}\n` +
        `• **Date Found:** ${payload.date_found}\n` +
        `• **Custody Desk:** ${payload.custody_location}\n` +
        `• **Description:** ${payload.description}\n\n` +
        `Reply **Confirm** to save this submission, or **Cancel** to discard.`,
      pendingAction: {
        type: 'createFoundReport',
        payload,
      },
      contextUpdates: {
        activeFlow: null,
        foundDraft: null,
      },
      metadata: {
        confirmationCard: {
          actionLabel: 'Confirm & Submit Found Item',
          summary: payload,
        },
      },
      quickReplies: ['Confirm', 'Cancel'],
    };
  },

  executeConfirmed({ db, actor, payload }) {
    const res = createFoundReport(db, actor, payload);
    if (!res.ok) {
      return {
        agentName: this.name,
        reply: `Unable to submit found item: ${res.error}`,
        quickReplies: ['Try Again', 'Talk to Human Support'],
      };
    }
    return {
      agentName: this.name,
      reply:
        `Thank you! Found-item submission **${res.item.report_code}** (${res.item.title}) is now logged at **${res.item.custody_location}**. ` +
        `Our AI matcher checked existing lost reports and found **${res.matchesCount}** potential match(es).`,
      metadata: {
        createdReport: res.item,
      },
      quickReplies: [`Track ${res.item.report_code}`, 'Search Lost Reports'],
    };
  },
};

import { findPotentialMatches, searchFoundItems, searchLostItems } from '../services/chatbotTools.js';
import { retrieveRagDocuments } from '../services/ragService.js';

export const MatchingAssistanceAgent = {
  name: 'MatchingAssistanceAgent',
  handle({ db, actor, analysis }) {
    const { entities, normalizedText } = analysis;
    const isScoreQuestion = /\b(score|percentage|explain|why|how.*match|breakdown|confidence)\b/i.test(normalizedText);

    const ragDocs = isScoreQuestion ? retrieveRagDocuments(db, 'AI match score breakdown confidence', 1) : [];

    // If user asked for a specific report code
    if (entities.reportCode) {
      const matchResult = findPotentialMatches(db, actor, { reportCode: entities.reportCode });
      if (!matchResult.ok) {
        return {
          agentName: this.name,
          reply: matchResult.error,
          quickReplies: actor ? ['Show My Matches', 'Search Found Items'] : ['Search Found Items'],
        };
      }
      if (!matchResult.matches.length) {
        return {
          agentName: this.name,
          reply: `I checked **${entities.reportCode}** against all currently available items in our database, and there are no strong AI matches yet. Would you like to update your report description or create a support alert?`,
          quickReplies: ['Update Report Details', 'Create Support Ticket'],
        };
      }

      const lines = matchResult.matches.slice(0, 3).map((m, idx) => {
        const target = m.foundItem || m.lostItem;
        const b = m.breakdown || {};
        return (
          `${idx + 1}. **${target.report_code} — ${target.title}** (**${m.matchScore}% match**)\n` +
          `   • Location: ${target.location_found || target.location_lost} | Custody: ${target.custody_location || 'N/A'}\n` +
          `   • Score Breakdown: Category ${b.categoryScore ?? 0}%, Title ${b.titleScore ?? 0}%, Description ${b.descriptionScore ?? 0}%, Color/Brand ${b.colorBrandScore ?? 0}%, Location ${b.locationScore ?? 0}%\n` +
          `   • Why it matched: ${b.explanation}`
        );
      });

      const ragNote = ragDocs.length ? `\n\n*Policy note:* ${ragDocs[0].content}` : '';
      return {
        agentName: this.name,
        reply: `Here are the top verified AI matches for **${entities.reportCode}**:\n\n${lines.join('\n\n')}${ragNote}`,
        metadata: {
          matches: matchResult.matches.slice(0, 3),
          ragSources: ragDocs.map((d) => d.title),
        },
        quickReplies: ['Check Verification Status', 'How does verification work?', 'Talk to Human Support'],
      };
    }

    // Search query or user's own matches
    const isSearchingLost = /\blost\b/i.test(normalizedText) && !/\bfound\b/i.test(normalizedText);
    const searchKeywords = [entities.color, entities.brand, entities.category === 'Wallet/ID' ? 'wallet' : entities.category, entities.location]
      .filter(Boolean)
      .join(' ') || normalizedText;

    if (actor && /\b(my|mine)\b/i.test(normalizedText) && /\bmatch/i.test(normalizedText)) {
      const myMatches = findPotentialMatches(db, actor, {});
      if (myMatches.ok && myMatches.matches.length > 0) {
        const summary = myMatches.matches
          .slice(0, 3)
          .map(
            (m) =>
              `• For **${m.lostCode || ''}**: **${m.foundItem.report_code}** (${m.foundItem.title}) — **${m.matchScore}% match** (${m.breakdown.explanation})`
          )
          .join('\n');
        return {
          agentName: this.name,
          reply: `Here are the top AI matches across your lost-item reports:\n${summary}`,
          metadata: { matches: myMatches.matches.slice(0, 3) },
          quickReplies: ['Check Verification Status', 'Understanding Recovery Steps'],
        };
      }
    }

    if (isSearchingLost) {
      const res = searchLostItems(db, actor, { query: searchKeywords, category: entities.category });
      if (!res.items.length) {
        return {
          agentName: this.name,
          reply: 'No matching lost-item reports were found in the database for that query.',
          quickReplies: ['Report Found Item', 'Search Found Items'],
        };
      }
      const list = res.items
        .slice(0, 4)
        .map((i) => `• **${i.report_code}** — ${i.title} (${i.category}, lost near ${i.location_lost} on ${i.date_lost})`)
        .join('\n');
      return {
        agentName: this.name,
        reply: `I found **${res.totalCount}** lost-item report(s) matching your search:\n${list}`,
        metadata: { items: res.items.slice(0, 4) },
        quickReplies: ['Report Found Item', 'Talk to Human Support'],
      };
    }

    // Default: search found items + compute ad-hoc match scores
    const foundRes = searchFoundItems(db, actor, { query: searchKeywords, category: entities.category });
    const adHocMatches = findPotentialMatches(db, actor, { query: searchKeywords });

    if (foundRes.items.length === 0 && (!adHocMatches.matches || adHocMatches.matches.length === 0)) {
      return {
        agentName: this.name,
        reply:
          'I searched our verified found-items database and did not find an active match for those details yet. Would you like to file a Lost Item Report so our AI watches for future matches?',
        quickReplies: ['Report Lost Item', 'Create Support Ticket'],
      };
    }

    const displayItems =
      adHocMatches.matches && adHocMatches.matches.length > 0
        ? adHocMatches.matches.slice(0, 4).map(
            (m) =>
              `• **${m.foundItem.report_code}** — ${m.foundItem.title} (**${m.matchScore}% match**, found at ${m.foundItem.location_found}, held at ${m.foundItem.custody_location})`
          )
        : foundRes.items
            .slice(0, 4)
            .map(
              (f) =>
                `• **${f.report_code}** — ${f.title} (found at ${f.location_found} on ${f.date_found}, held at ${f.custody_location})`
            );

    const ragNote = ragDocs.length ? `\n\n*How scores work:* ${ragDocs[0].content}` : '';
    return {
      agentName: this.name,
      reply: `Here are the closest found items from our database:\n${displayItems.join('\n')}${ragNote}`,
      metadata: {
        items: foundRes.items.slice(0, 4),
        matches: adHocMatches.matches?.slice(0, 4) || [],
        ragSources: ragDocs.map((d) => d.title),
      },
      quickReplies: ['Report Lost Item', 'How does verification work?', 'Talk to Human Support'],
    };
  },
};

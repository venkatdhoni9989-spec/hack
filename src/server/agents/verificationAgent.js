import { getVerificationStatus, getRecoveryStatus } from '../services/chatbotTools.js';
import { retrieveRagDocuments } from '../services/ragService.js';

export const VerificationAssistanceAgent = {
  name: 'VerificationAssistanceAgent',
  handle({ db, actor, analysis, intent }) {
    const { entities, normalizedText } = analysis;
    const targetCode = entities.claimCodes[0] || entities.reportCode || '';
    const isRecovery = intent === 'recovery' || /\b(recovery|pickup|pick up|code|collect|retrieve|shipping|courier)\b/i.test(normalizedText);

    const ragDocs = retrieveRagDocuments(
      db,
      isRecovery ? 'recovery pickup code shipping hours' : 'ownership verification rules process',
      2
    );

    if (intent === 'autonomous_approval_request') {
      return {
        agentName: this.name,
        reply:
          'I cannot approve or verify ownership claims autonomously. For security, every claim must be reviewed and approved by an authorized Lost & Found staff member after checking your proof against the item’s private verification record.',
        metadata: { ragSources: ragDocs.map((d) => d.title) },
        quickReplies: ['Check Verification Status', 'Talk to Human Support'],
      };
    }

    if (isRecovery) {
      if (!actor) {
        const policyText = ragDocs.map((d) => `• **${d.title}:** ${d.content}`).join('\n');
        return {
          agentName: this.name,
          reply: `Here are our verified recovery & pickup procedures:\n${policyText}\n\nPlease **sign in** to view your personal pickup code and recovery status.`,
          metadata: { ragSources: ragDocs.map((d) => d.title) },
          quickReplies: ['How does verification work?', 'Talk to Human Support'],
        };
      }

      const rec = getRecoveryStatus(db, actor, { code: targetCode });
      if (!rec.ok) {
        return {
          agentName: this.name,
          reply: `${rec.error}${ragDocs.length ? `\n\n*Recovery guide:* ${ragDocs[0].content}` : ''}`,
          metadata: { ragSources: ragDocs.map((d) => d.title) },
          quickReplies: ['Check My Verification Status', 'Create Support Ticket'],
        };
      }

      if (!rec.recoveries.length) {
        return {
          agentName: this.name,
          reply: `You do not have any active recovery claims yet.${ragDocs.length ? `\n\n*How recovery works:* ${ragDocs[0].content}` : ''}`,
          metadata: { ragSources: ragDocs.map((d) => d.title) },
          quickReplies: ['Check My Matches', 'Report Lost Item'],
        };
      }

      const lines = rec.recoveries.map(
        (r) =>
          `• **${r.claim_code}** (${r.found_title}, ${r.found_code}): Verification **${r.verification_status}**, Recovery **${r.recovery_status}**\n` +
          `  Pickup Location: ${r.pickup_location} | Pickup Code: **${r.pickup_code}** | Schedule: ${r.scheduled_date}`
      );
      return {
        agentName: this.name,
        reply: `Here is your recovery status:\n${lines.join('\n')}${ragDocs.length ? `\n\n*Pickup instructions:* ${ragDocs[0].content}` : ''}`,
        metadata: { recoveries: rec.recoveries, ragSources: ragDocs.map((d) => d.title) },
        quickReplies: ['How do I schedule shipping?', 'Talk to Human Support'],
      };
    }

    // Verification inquiry
    const isGeneralHow = /\b(how|explain|process|work|rule|what is needed|prove)\b/i.test(normalizedText) && !targetCode;
    if (!actor || isGeneralHow) {
      const guide = ragDocs.length
        ? ragDocs.map((d) => `• **${d.title}:** ${d.content}`).join('\n')
        : 'Ownership claims are reviewed by staff using non-public proof such as serial numbers or unique contents. Private verification answers are never shared.';
      if (!actor) {
        return {
          agentName: this.name,
          reply: `${guide}\n\nSign in anytime if you want me to check your personal claim status.`,
          metadata: { ragSources: ragDocs.map((d) => d.title) },
          quickReplies: ['Recovery Procedures', 'Search Found Items'],
        };
      }
      if (isGeneralHow) {
        const mine = getVerificationStatus(db, actor, {});
        const mineText =
          mine.ok && mine.claims.length > 0
            ? `\n\nYour current claim(s): ${mine.claims.map((c) => `**${c.claim_code}** (${c.found_title}: ${c.verification_status})`).join(', ')}.`
            : '';
        return {
          agentName: this.name,
          reply: `${guide}${mineText}`,
          metadata: { ragSources: ragDocs.map((d) => d.title) },
          quickReplies: ['Check Recovery Status', 'Talk to Human Support'],
        };
      }
    }

    const ver = getVerificationStatus(db, actor, { code: targetCode });
    if (!ver.ok) {
      return {
        agentName: this.name,
        reply: ver.error,
        quickReplies: ['How does verification work?', 'Talk to Human Support'],
      };
    }
    if (!ver.claims.length) {
      return {
        agentName: this.name,
        reply: 'You have no ownership verification claims yet. If you see an AI match for your lost item, you can submit a claim with identifying proof on the Matches & Claims page.',
        quickReplies: ['Check My Matches', 'How does verification work?'],
      };
    }

    const lines = ver.claims.map(
      (c) =>
        `• **${c.claim_code}** for **${c.found_title}** (${c.found_code}): Verification is **${c.verification_status}**, Recovery is **${c.recovery_status}** (Desk: ${c.custody_location}).`
    );
    return {
      agentName: this.name,
      reply: `Here is your ownership verification status (private security answers remain protected):\n${lines.join('\n')}`,
      metadata: { claims: ver.claims, ragSources: ragDocs.map((d) => d.title) },
      quickReplies: ['Check Recovery & Pickup Code', 'Talk to Human Support'],
    };
  },
};

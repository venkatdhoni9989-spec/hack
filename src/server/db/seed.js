import { createDatabase } from './connection.js';
import { getConfig } from '../config.js';
import { hashPassword } from '../middleware/auth.js';
import { recomputeMatchesForLostItem } from '../services/matchingService.js';

export const RAG_KNOWLEDGE_DOCS = [
  {
    doc_key: 'faq-lost-reporting',
    title: 'How to Report a Lost Belonging',
    category: 'reporting',
    keywords: 'lost report submit missing item details location date',
    content:
      'To report a lost item, provide the item title, category (e.g., Electronics, Wallet/ID, Bag, Keys, Accessories, Documents), color, brand, last known location, date lost, and distinctive identifying features. Never share sensitive passwords or PINs in public descriptions; use the private identifying details field so staff can verify ownership.',
  },
  {
    doc_key: 'faq-found-reporting',
    title: 'How to Report a Found Belonging',
    category: 'reporting',
    keywords: 'found report submit turn in desk custody',
    content:
      'If you found an item, submit a found-item report with the item type, approximate location found, date found, and where the item is currently held (such as Central Lost & Found Desk, Terminal 2 Security Desk, or Library Front Desk). Add a private verification question (for example, a unique sticker, engraved initials, or card name inside) whose answer stays hidden from claimants.',
  },
  {
    doc_key: 'guide-ai-matching',
    title: 'Understanding AI Match Results and Confidence Scores',
    category: 'matching',
    keywords: 'ai match score percentage breakdown confidence suggested',
    content:
      'Our AI matching engine compares lost reports against found submissions across six weighted factors: Category (25%), Item Title Similarity (25%), Description Keywords (20%), Color & Brand (15%), Location Overlap (10%), and Date Chronology (5%). Scores of 75%+ indicate a High Match, 55–74% a Moderate Match, and 35–54% a Partial Match. An AI match suggests a candidate only; it never confirms ownership automatically.',
  },
  {
    doc_key: 'rules-ownership-verification',
    title: 'Ownership Verification Process & Security Policy',
    category: 'verification',
    keywords: 'verification ownership claim prove security question private answer approve',
    content:
      'To protect belongings from fraudulent claims, every match requires human-reviewed ownership verification. Claimants must provide specific non-public proof (such as serial numbers, lock-screen descriptions, contents inside a bag/wallet, or receipts). Staff compare submitted proof against the finder’s private verification record. The AI chatbot can check your verification status and explain the steps, but it can never reveal private verification answers or approve ownership claims autonomously.',
  },
  {
    doc_key: 'guide-recovery-pickup',
    title: 'Item Recovery, Pickup Codes, and Shipping Procedures',
    category: 'recovery',
    keywords: 'recovery pickup code id hours desk shipping collect retrieve',
    content:
      'Once your ownership claim is marked Verified, your recovery status updates to Ready for Pickup and you receive a unique 8-character Pickup Code (e.g., PKP-8492). Bring a valid government-issued photo ID and your Pickup Code to the listed custody desk during operating hours (Mon–Sat, 8:00 AM – 8:00 PM). If you cannot pick up in person, you can request insured courier shipping via a support ticket (recipient pays shipping fees).',
  },
  {
    doc_key: 'faq-report-updates',
    title: 'Updating or Closing an Existing Report',
    category: 'reporting',
    keywords: 'update edit modify change report details close cancel',
    content:
      'You can update your own lost or found report details (such as adding a clearer description, correcting the location/date, or closing a report if you found the item yourself). Only the report owner or an authorized administrator may modify a report. The chatbot will always summarize proposed updates and ask for confirmation before saving changes.',
  },
  {
    doc_key: 'policy-privacy-protection',
    title: 'Privacy, Data Protection, and Contact Confidentiality',
    category: 'policy',
    keywords: 'privacy contact email phone personal data security unauthorized',
    content:
      'User email addresses, phone numbers, private identifying notes, and finder verification answers are strictly confidential. Public search results only show non-sensitive item attributes. Neither users nor the AI chatbot may access another user’s private reports, claims, tickets, or contact details.',
  },
  {
    doc_key: 'policy-complaints-escalation',
    title: 'Handling Complaints, Disputes, and Human Support Escalation',
    category: 'support',
    keywords: 'complaint dispute damaged missing staff human agent escalate handover',
    content:
      'If you have a complaint, believe an item was misclaimed, report a damaged item, or need urgent human assistance, you can ask for human support at any time. The chatbot will escalate your conversation to our Customer Service Team by creating a Support Ticket with your full chat transcript attached. High-priority disputes are reviewed within 2 business hours.',
  },
  {
    doc_key: 'faq-unclaimed-retention',
    title: 'Retention Period for Unclaimed Items',
    category: 'policy',
    keywords: 'retention how long kept storage days expired',
    content:
      'Found items are held securely for 90 days from the date of submission. High-value electronics and official IDs/passports are transferred to campus/municipal security after 30 days if unclaimed. After 90 days, unclaimed items are donated or responsibly recycled according to local regulations.',
  },
  {
    doc_key: 'faq-support-sla',
    title: 'Customer Support Hours, Ticket Statuses, and Satisfaction Feedback',
    category: 'support',
    keywords: 'support ticket status open in progress waiting resolved closed sla hours csat',
    content:
      'Support tickets move through five statuses: Open, In Progress, Waiting for User, Resolved, and Closed. Standard response SLA is under 4 hours (urgent issues under 1 hour). After a ticket is Resolved or Closed, you can submit a 1–5 star Customer Satisfaction (CSAT) rating and feedback to help us improve.',
  },
];

export function seedDatabase(db, { force = false } = {}) {
  const existingUsers = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
  if (existingUsers > 0 && !force) {
    return { seeded: false };
  }

  if (force) {
    db.exec(`
      DELETE FROM chat_messages;
      DELETE FROM chat_sessions;
      DELETE FROM support_tickets;
      DELETE FROM ownership_claims;
      DELETE FROM item_matches;
      DELETE FROM found_items;
      DELETE FROM lost_items;
      DELETE FROM rag_documents;
      DELETE FROM users;
    `);
  }

  // 1. Seed Users
  const insertUser = db.prepare(`
    INSERT INTO users (name, email, password_hash, role, phone)
    VALUES (?, ?, ?, ?, ?)
  `);

  const alexId = insertUser.run('Alex Rivera', 'alex@example.com', hashPassword('User123!'), 'user', '+1-555-0142').lastInsertRowid;
  const mayaId = insertUser.run('Maya Chen', 'maya@example.com', hashPassword('User123!'), 'user', '+1-555-0199').lastInsertRowid;
  const sarahId = insertUser.run('Sarah Jenkins', 'sarah.agent@lostfound.io', hashPassword('Agent123!'), 'agent', '+1-555-0101').lastInsertRowid;
  const adminId = insertUser.run('Jordan Patel', 'admin@lostfound.io', hashPassword('Admin123!'), 'admin', '+1-555-0100').lastInsertRowid;

  // 2. Seed Lost Items
  const insertLost = db.prepare(`
    INSERT INTO lost_items (report_code, user_id, title, category, description, color, brand, location_lost, date_lost, status, private_identifying_details)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const lost1Id = insertLost.run(
    'LF-2026-101',
    alexId,
    'Black Leather Bifold Wallet',
    'Wallet/ID',
    'Slim black leather wallet containing transit pass, gym card, and a university library card.',
    'Black',
    'Bellroy',
    'Terminal 2 Gate B12',
    '2026-12-06',
    'matched',
    'University library card says Alex Rivera; small scratch near bottom corner'
  ).lastInsertRowid;

  const lost2Id = insertLost.run(
    'LF-2026-102',
    alexId,
    'Silver MacBook Pro 14 Laptop',
    'Electronics',
    'Silver 14-inch MacBook Pro in a dark grey felt sleeve with a tiny astronomy sticker on the charger.',
    'Silver',
    'Apple',
    'Main Library Floor 3',
    '2026-12-08',
    'verification_pending',
    'Serial ending in 9X4Q; lock screen shows Mount Rainier photo'
  ).lastInsertRowid;

  const lost3Id = insertLost.run(
    'LF-2026-103',
    mayaId,
    'Blue Sony Wireless Headphones',
    'Electronics',
    'Midnight blue over-ear noise cancelling headphones in a hard zipper case.',
    'Blue',
    'Sony',
    'Student Union Cafe',
    '2026-12-07',
    'matched',
    'Initials M.C. written inside the carrying case mesh pocket'
  ).lastInsertRowid;

  // 3. Seed Found Items
  const insertFound = db.prepare(`
    INSERT INTO found_items (report_code, user_id, title, category, description, color, brand, location_found, date_found, custody_location, status, private_verification_question, private_verification_answer)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const found1Id = insertFound.run(
    'FD-2026-201',
    sarahId,
    'Black Leather Wallet',
    'Wallet/ID',
    'Black leather bifold wallet found near boarding seats at Gate B12.',
    'Black',
    'Bellroy',
    'Terminal 2 Gate B12',
    '2026-12-06',
    'Terminal 2 Security Lost & Found Desk',
    'matched',
    'What full name appears on the library card inside the wallet?',
    'Alex Rivera'
  ).lastInsertRowid;

  const found2Id = insertFound.run(
    'FD-2026-202',
    sarahId,
    'Silver Apple Laptop in Grey Sleeve',
    'Electronics',
    '14-inch silver Apple MacBook found on study table on Floor 3.',
    'Silver',
    'Apple',
    'Main Library Floor 3',
    '2026-12-08',
    'Central Lost & Found Desk (Building A, Room 104)',
    'claimed',
    'What are the last 4 characters of the serial number?',
    '9X4Q'
  ).lastInsertRowid;

  const found3Id = insertFound.run(
    'FD-2026-203',
    adminId,
    'Navy Blue Over-Ear Headphones',
    'Electronics',
    'Sony wireless headphones in a hard zip case left on cafe booth.',
    'Blue',
    'Sony',
    'Student Union Cafe',
    '2026-12-07',
    'Student Union Info Desk',
    'matched',
    'What initials are written inside the case mesh pocket?',
    'M.C.'
  ).lastInsertRowid;

  insertFound.run(
    'FD-2026-204',
    sarahId,
    'Stainless Steel Water Bottle',
    'Accessories',
    'Matte green insulated water bottle with national park stickers.',
    'Green',
    'Hydro Flask',
    'North Campus Gym',
    '2026-12-09',
    'Central Lost & Found Desk',
    'available',
    'Which national park sticker is largest on the front?',
    'Yosemite'
  );

  // 4. Compute real AI Matches
  recomputeMatchesForLostItem(db, lost1Id, 35);
  recomputeMatchesForLostItem(db, lost2Id, 35);
  recomputeMatchesForLostItem(db, lost3Id, 35);

  // 5. Seed Ownership Claims
  const insertClaim = db.prepare(`
    INSERT INTO ownership_claims (claim_code, user_id, lost_item_id, found_item_id, verification_status, recovery_status, pickup_code, pickup_location, scheduled_date, submitted_proof, reviewer_notes, reviewed_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertClaim.run(
    'CLM-301',
    alexId,
    lost2Id,
    found2Id,
    'verified',
    'ready_for_pickup',
    'PKP-8492',
    'Central Lost & Found Desk (Building A, Room 104)',
    '2026-12-11',
    'Serial ends in 9X4Q and lock screen wallpaper is Mount Rainier.',
    'Serial number verified against device label.',
    sarahId
  );

  insertClaim.run(
    'CLM-302',
    alexId,
    lost1Id,
    found1Id,
    'under_review',
    'not_started',
    '',
    'Terminal 2 Security Lost & Found Desk',
    '',
    'Bellroy black wallet with my university library card.',
    'Awaiting secondary check by Terminal 2 desk officer.',
    null
  );

  insertClaim.run(
    'CLM-303',
    mayaId,
    lost3Id,
    found3Id,
    'verified',
    'scheduled',
    'PKP-5521',
    'Student Union Info Desk',
    '2026-12-12',
    'Initials M.C. inside mesh pocket.',
    'Verified by desk staff.',
    sarahId
  );

  // 6. Seed Support Tickets
  const insertTicket = db.prepare(`
    INSERT INTO support_tickets (
      ticket_id, user_id, subject, issue_category, description, priority,
      assigned_support_agent, ticket_status, conversation_history, internal_notes,
      escalated_from_chat, first_response_at, resolved_at, response_time_minutes, resolution_time_minutes,
      csat_rating, csat_feedback, csat_comments, csat_submitted_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertTicket.run(
    'TKT-1001',
    alexId,
    'Confirm pickup window for MacBook claim CLM-301',
    'recovery',
    'My MacBook claim CLM-301 is verified. Can I pick it up tomorrow at 5:30 PM?',
    'medium',
    sarahId,
    'In Progress',
    JSON.stringify([
      {
        id: 'msg-1',
        senderId: alexId,
        senderName: 'Alex Rivera',
        senderRole: 'user',
        message: 'My MacBook claim CLM-301 is verified. Can I pick it up tomorrow at 5:30 PM?',
        timestamp: '2026-12-09T10:15:00Z',
      },
      {
        id: 'msg-2',
        senderId: sarahId,
        senderName: 'Sarah Jenkins',
        senderRole: 'agent',
        message: 'Yes! Central Lost & Found Desk is open until 8:00 PM. Bring photo ID and code PKP-8492.',
        timestamp: '2026-12-09T10:35:00Z',
      },
    ]),
    JSON.stringify([
      {
        id: 'note-1',
        authorId: sarahId,
        authorName: 'Sarah Jenkins',
        note: 'Confirmed device is stored in Locker #4 at Building A.',
        timestamp: '2026-12-09T10:34:00Z',
      },
    ]),
    0,
    '2026-12-09T10:35:00Z',
    null,
    20,
    null,
    null,
    '',
    '',
    null,
    '2026-12-09T10:15:00Z',
    '2026-12-09T10:35:00Z'
  );

  insertTicket.run(
    'TKT-1002',
    alexId,
    'Update location details on lost wallet LF-2026-101',
    'lost_report',
    'I remembered I also stopped at Terminal 2 Coffee Kiosk before Gate B12.',
    'low',
    null,
    'Open',
    JSON.stringify([
      {
        id: 'msg-1',
        senderId: alexId,
        senderName: 'Alex Rivera',
        senderRole: 'user',
        message: 'I remembered I also stopped at Terminal 2 Coffee Kiosk before Gate B12.',
        timestamp: '2026-12-09T14:00:00Z',
      },
    ]),
    '[]',
    0,
    null,
    null,
    null,
    null,
    null,
    '',
    '',
    null,
    '2026-12-09T14:00:00Z',
    '2026-12-09T14:00:00Z'
  );

  insertTicket.run(
    'TKT-1003',
    alexId,
    'Question about shipping lost keys',
    'recovery',
    'Previously asked whether courier shipping is available for verified items.',
    'medium',
    sarahId,
    'Resolved',
    JSON.stringify([
      {
        id: 'msg-1',
        senderId: alexId,
        senderName: 'Alex Rivera',
        senderRole: 'user',
        message: 'Do you offer insured courier shipping for verified items?',
        timestamp: '2026-12-05T09:00:00Z',
      },
      {
        id: 'msg-2',
        senderId: sarahId,
        senderName: 'Sarah Jenkins',
        senderRole: 'agent',
        message: 'Yes, we provide insured shipping once verification is complete.',
        timestamp: '2026-12-05T09:25:00Z',
      },
    ]),
    '[]',
    1,
    '2026-12-05T09:25:00Z',
    '2026-12-05T11:10:00Z',
    25,
    130,
    5,
    'Fast response, Clear communication',
    'Sarah answered quickly and explained all options clearly.',
    '2026-12-05T12:00:00Z',
    '2026-12-05T09:00:00Z',
    '2026-12-05T11:10:00Z'
  );

  insertTicket.run(
    'TKT-1004',
    mayaId,
    'Private inquiry regarding Sony headphones CLM-303',
    'verification',
    'Maya Chen private support inquiry about pickup timing.',
    'medium',
    sarahId,
    'Resolved',
    JSON.stringify([
      {
        id: 'msg-1',
        senderId: mayaId,
        senderName: 'Maya Chen',
        senderRole: 'user',
        message: 'Can my sister collect my headphones with authorization?',
        timestamp: '2026-12-08T11:00:00Z',
      },
      {
        id: 'msg-2',
        senderId: sarahId,
        senderName: 'Sarah Jenkins',
        senderRole: 'agent',
        message: 'Yes, with a signed note and copy of your photo ID plus PKP-5521.',
        timestamp: '2026-12-08T11:45:00Z',
      },
    ]),
    JSON.stringify([
      {
        id: 'note-maya-1',
        authorId: sarahId,
        authorName: 'Sarah Jenkins',
        note: 'Internal staff note: verified Maya phone number on file.',
        timestamp: '2026-12-08T11:44:00Z',
      },
    ]),
    0,
    '2026-12-08T11:45:00Z',
    '2026-12-08T13:00:00Z',
    45,
    120,
    4,
    'Helpful resolution',
    'Helpful answer.',
    '2026-12-08T14:00:00Z',
    '2026-12-08T11:00:00Z',
    '2026-12-08T13:00:00Z'
  );

  // 7. Seed RAG Documents
  const insertRag = db.prepare(`
    INSERT INTO rag_documents (doc_key, title, category, content, keywords)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const doc of RAG_KNOWLEDGE_DOCS) {
    insertRag.run(doc.doc_key, doc.title, doc.category, doc.content, doc.keywords);
  }

  return { seeded: true };
}

// Allow running directly via `npm run seed`
const isDirectRun = process.argv[1] && process.argv[1].endsWith('seed.js');
if (isDirectRun) {
  const cfg = getConfig();
  const db = createDatabase(cfg.dbPath);
  const res = seedDatabase(db, { force: process.argv.includes('--force') });
  console.log('Seed result:', res);
  db.close();
}

import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function createDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  initSchema(db);
  return db;
}

export function initSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user', 'agent', 'admin')),
      phone TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS lost_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_code TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      color TEXT DEFAULT '',
      brand TEXT DEFAULT '',
      location_lost TEXT NOT NULL,
      date_lost TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open', 'matched', 'verification_pending', 'recovered', 'closed')),
      private_identifying_details TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS found_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_code TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      color TEXT DEFAULT '',
      brand TEXT DEFAULT '',
      location_found TEXT NOT NULL,
      date_found TEXT NOT NULL,
      custody_location TEXT NOT NULL DEFAULT 'Central Lost & Found Desk',
      status TEXT NOT NULL DEFAULT 'available' CHECK(status IN ('available', 'matched', 'claimed', 'returned', 'closed')),
      private_verification_question TEXT DEFAULT '',
      private_verification_answer TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS item_matches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lost_item_id INTEGER NOT NULL,
      found_item_id INTEGER NOT NULL,
      match_score REAL NOT NULL,
      score_breakdown TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'suggested' CHECK(status IN ('suggested', 'reviewed', 'dismissed', 'claimed')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(lost_item_id, found_item_id),
      FOREIGN KEY (lost_item_id) REFERENCES lost_items(id) ON DELETE CASCADE,
      FOREIGN KEY (found_item_id) REFERENCES found_items(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ownership_claims (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      claim_code TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      lost_item_id INTEGER,
      found_item_id INTEGER NOT NULL,
      verification_status TEXT NOT NULL DEFAULT 'pending_questions' CHECK(verification_status IN ('pending_questions', 'under_review', 'verified', 'rejected')),
      recovery_status TEXT NOT NULL DEFAULT 'not_started' CHECK(recovery_status IN ('not_started', 'ready_for_pickup', 'scheduled', 'picked_up', 'shipped')),
      pickup_code TEXT DEFAULT '',
      pickup_location TEXT DEFAULT '',
      scheduled_date TEXT DEFAULT '',
      submitted_proof TEXT DEFAULT '',
      reviewer_notes TEXT DEFAULT '',
      reviewed_by INTEGER,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (lost_item_id) REFERENCES lost_items(id) ON DELETE SET NULL,
      FOREIGN KEY (found_item_id) REFERENCES found_items(id) ON DELETE CASCADE,
      FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ticket_id TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL,
      subject TEXT NOT NULL,
      issue_category TEXT NOT NULL DEFAULT 'other',
      description TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'medium' CHECK(priority IN ('low', 'medium', 'high', 'urgent')),
      assigned_support_agent INTEGER,
      ticket_status TEXT NOT NULL DEFAULT 'Open' CHECK(ticket_status IN ('Open', 'In Progress', 'Waiting for User', 'Resolved', 'Closed')),
      conversation_history TEXT NOT NULL DEFAULT '[]',
      internal_notes TEXT NOT NULL DEFAULT '[]',
      escalated_from_chat INTEGER NOT NULL DEFAULT 0,
      chat_session_id TEXT DEFAULT '',
      first_response_at TEXT,
      resolved_at TEXT,
      response_time_minutes REAL,
      resolution_time_minutes REAL,
      csat_rating INTEGER CHECK(csat_rating IS NULL OR (csat_rating >= 1 AND csat_rating <= 5)),
      csat_feedback TEXT DEFAULT '',
      csat_comments TEXT DEFAULT '',
      csat_submitted_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (assigned_support_agent) REFERENCES users(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS chat_sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER,
      session_secret_hash TEXT NOT NULL,
      active_agent TEXT NOT NULL DEFAULT 'CustomerIntentAgent',
      pending_action TEXT DEFAULT NULL,
      context_memory TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'system')),
      content TEXT NOT NULL,
      agent_name TEXT DEFAULT '',
      quick_replies TEXT NOT NULL DEFAULT '[]',
      metadata TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS rag_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doc_key TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      content TEXT NOT NULL,
      keywords TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_lost_items_user ON lost_items(user_id);
    CREATE INDEX IF NOT EXISTS idx_found_items_user ON found_items(user_id);
    CREATE INDEX IF NOT EXISTS idx_claims_user ON ownership_claims(user_id);
    CREATE INDEX IF NOT EXISTS idx_tickets_user ON support_tickets(user_id);
    CREATE INDEX IF NOT EXISTS idx_tickets_status ON support_tickets(ticket_status);
    CREATE INDEX IF NOT EXISTS idx_chat_messages_session ON chat_messages(session_id);
  `);
}

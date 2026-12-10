# FindBack AI — Lost & Found Platform + Module 23: AI Customer Service Chatbot

A full-stack Lost & Found web platform featuring an integrated, database-connected, agentic AI Customer Service Chatbot with Retrieval-Augmented Generation (RAG), support ticketing, human customer service dashboard, Customer Satisfaction (CSAT) tracking, and administrator analytics.

## Features Implemented

### 1. Chatbot Interface (`public/js/components/chatbot.js`)
- Floating chatbot button on every page (`Home`, `Lost Items`, `Found Items`, `AI Matches & Claims`, `Support Tickets`, `Support Desk`, `Admin Analytics`).
- Modern expandable chat window (responsive desktop drawer + mobile full-screen sheet).
- Animated typing indicators, message timestamps, persistent SQLite chat history, context-aware quick-reply chips, RAG source badges, and clear loading/error banners.
- One-click **Human Help** handover button.

### 2. Agentic AI & RAG Workflow (`src/server/agents/` & `src/server/services/`)
- **CustomerIntentAgent**: Typo-tolerant normalization, multi-question decomposition, entity extraction (`LF-`, `FD-`, `CLM-`, `TKT-`), and security guardrail detection.
- **LostItemAssistanceAgent**: Multi-turn slot collection + mandatory confirmation before creating lost reports + automatic AI match lookup.
- **FoundItemAssistanceAgent**: Multi-turn slot collection + confirmation before logging found items.
- **MatchingAssistanceAgent**: Searches real database items and explains 6-factor AI match confidence scores.
- **VerificationAssistanceAgent**: Checks claim verification & recovery pickup status without ever exposing private verification answers or approving claims autonomously.
- **SupportAgent**: Tracks/updates reports (with confirmation), creates/tracks support tickets, and answers FAQs via RAG.
- **EscalationAgent**: Transfers complaints, disputes, and handover requests into prioritized `SupportTicket` records with attached chat transcripts.
- **Gemini API Integration** (`src/server/services/geminiClient.js`): Calls Google Gemini when `GEMINI_API_KEY` is configured and falls back cleanly if the AI service is unavailable or unconfigured.

### 3. Human Customer Support, Ticketing & CSAT
- `POST /api/support/tickets`
- `GET /api/support/tickets`
- `GET /api/support/tickets/:id`
- `PATCH /api/support/tickets/:id`
- `POST /api/support/tickets/:id/messages`
- `POST /api/support/tickets/:id/csat`
- `GET /api/support/analytics`
- Dedicated **Support Desk** (`#/agent-desk`) for agents/admins: ticket queue, agent assignment, customer replies, status transitions (`Open`, `In Progress`, `Waiting for User`, `Resolved`, `Closed`), staff-only internal notes, and automatic response/resolution time tracking.
- **Admin Analytics** (`#/analytics`): ticket volume, chatbot escalation rate, average response/resolution times, average CSAT rating, rating distribution, and feedback comments.

## Running Locally

```bash
# Optional: configure Gemini API key
cp .env.example .env

# Start the server (auto-initializes and seeds SQLite database)
npm start
```

Open `http://127.0.0.1:3000` in your browser.

## Demo Accounts (Seeded Automatically)
- **Customer 1:** `alex@example.com` / `User123!`
- **Customer 2:** `maya@example.com` / `User123!`
- **Support Agent:** `sarah.agent@lostfound.io` / `Agent123!`
- **Administrator:** `admin@lostfound.io` / `Admin123!`

## Running Automated Tests

```bash
npm test
```

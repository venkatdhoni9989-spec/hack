import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '../..');

function loadDotEnv() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

export function getConfig(overrides = {}) {
  return {
    port: Number(overrides.port ?? process.env.PORT ?? 3000),
    nodeEnv: overrides.nodeEnv ?? process.env.NODE_ENV ?? 'development',
    dbPath: overrides.dbPath ?? process.env.DB_PATH ?? path.join(ROOT_DIR, 'data', 'lostfound.db'),
    authSecret: overrides.authSecret ?? process.env.AUTH_SECRET ?? 'dev-lost-found-secret-2026-key',
    geminiApiKey: overrides.geminiApiKey ?? process.env.GEMINI_API_KEY ?? '',
    geminiModel: overrides.geminiModel ?? process.env.GEMINI_MODEL ?? 'gemini-2.5-flash',
    geminiEndpoint: overrides.geminiEndpoint ?? process.env.GEMINI_ENDPOINT ?? 'https://generativelanguage.googleapis.com/v1beta',
    chatRateLimitMax: Number(overrides.chatRateLimitMax ?? process.env.CHAT_RATE_LIMIT_MAX ?? 30),
    chatRateLimitWindowMs: Number(overrides.chatRateLimitWindowMs ?? process.env.CHAT_RATE_LIMIT_WINDOW_MS ?? 60000),
  };
}

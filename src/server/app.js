import path from 'node:path';
import { getConfig, ROOT_DIR } from './config.js';
import { createDatabase } from './db/connection.js';
import { seedDatabase } from './db/seed.js';
import { createHttpApp } from './httpApp.js';
import { attachUser } from './middleware/auth.js';
import { registerAuthRoutes } from './routes/authRoutes.js';
import { registerItemsRoutes } from './routes/itemsRoutes.js';
import { registerSupportRoutes } from './routes/supportRoutes.js';
import { registerChatRoutes } from './routes/chatRoutes.js';

export function createApp(configOverrides = {}) {
  const config = getConfig(configOverrides);
  const db = createDatabase(config.dbPath);
  seedDatabase(db);

  const app = createHttpApp();
  app.use(attachUser(db, config));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'Lost & Found AI Customer Service Platform',
      aiConfigured: Boolean(config.geminiApiKey),
      timestamp: new Date().toISOString(),
    });
  });

  registerAuthRoutes(app, db, config);
  registerItemsRoutes(app, db);
  registerSupportRoutes(app, db);
  registerChatRoutes(app, db, config);

  app.serveStatic(path.join(ROOT_DIR, 'public'));

  return { app, db, config };
}

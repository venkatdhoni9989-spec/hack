import { createApp } from './app.js';

const { app, db, config } = createApp();

const server = await app.listen(config.port, '127.0.0.1');
console.log(`Lost & Found Platform + Module 23 AI Chatbot running at http://127.0.0.1:${config.port}`);

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

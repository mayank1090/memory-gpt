require('dotenv').config({ quiet: true });

const http = require('http');
const app = require('./src/app');
const connectDB = require('./src/db/db');
const { createSocketServer } = require('./src/sockets/socket.server');

const REQUIRED_ENV = ['JWT_SECRET', 'MONGO_URI', 'GEMINI_API_KEY', 'PINECONE_API_KEY'];

async function start() {
  const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
  if (missing.length) {
    throw new Error(`Missing environment variables: ${missing.join(', ')} (see .env.example)`);
  }

  await connectDB();

  const server = http.createServer(app);
  createSocketServer(server);

  const port = Number(process.env.PORT) || 8000;
  server.listen(port, () => {
    console.log(`Server is running on port ${port}`);
  });
}

// Last-resort safety nets: log instead of dying silently on a stray rejection.
process.on('unhandledRejection', (reason) => {
  console.error('[fatal] unhandled promise rejection:', reason);
});

start().catch((err) => {
  console.error('Failed to start server:', err.message);
  process.exit(1);
});

import { config } from './config.js';
import { createPool } from './db/pool.js';
import { createResourceRepository } from './db/resourceRepository.js';
import { createAdminRepository } from './db/adminRepository.js';
import { createReviewRepository } from './db/reviewRepository.js';
import { createAuthService, MIN_JWT_SECRET_LENGTH } from './services/authService.js';
import { createAiFromConfig } from './ai/index.js';
import { createApp } from './app.js';

const pool = createPool();

let authService;
if (config.jwtSecret && config.jwtSecret.length >= MIN_JWT_SECRET_LENGTH) {
  authService = createAuthService({
    adminRepository: createAdminRepository(pool),
    jwtSecret: config.jwtSecret,
  });
} else {
  console.warn(
    `JWT_SECRET is missing or shorter than ${MIN_JWT_SECRET_LENGTH} characters: admin routes are disabled. See .env.example.`,
  );
}

const ai = createAiFromConfig({ gemini: config.gemini, groq: config.groq, timeoutMs: config.aiTimeoutMs });
console.log(
  ai.enabled
    ? `AI providers: ${[config.gemini.apiKey && `gemini (${config.gemini.model})`, config.groq.apiKey && `groq (${config.groq.model})`].filter(Boolean).join(', then ')}`
    : 'No AI API keys set: search uses database full-text matching only. See .env.example.',
);

if (config.proxySecret) {
  console.log('Direct access protection: on (only requests forwarded by Vercel are accepted)');
} else if (config.secureCookies) {
  console.warn(
    '*** PROXY_SECRET is not set: anyone can call this API directly and fake their IP address ' +
      'to get around rate limits. Set the same PROXY_SECRET here and in Vercel. ***',
  );
}

const app = createApp({
  repository: createResourceRepository(pool),
  ai,
  proxySecret: config.proxySecret,
  clientIpHeader: config.clientIpHeader,
  authService,
  reviewRepository: createReviewRepository(pool),
  secureCookies: config.secureCookies,
  corsOrigins: config.corsOrigins,
  maxQueryLength: config.maxQueryLength,
  maxResults: config.maxResults,
});

const server = app.listen(config.port, () => {
  // The process id makes a restart visible: a new number means the server restarted.
  console.log(`Resource Navigator API listening on port ${config.port} (process ${process.pid})`);
});
// Keep idle connections open longer than proxies in front of the API (the Vite dev
// proxy, hosting load balancers) so they never reuse a socket this server just closed.
server.keepAliveTimeout = 65_000;
server.headersTimeout = 66_000;

function shutdown() {
  server.close(() => pool.end());
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

// If something unexpected stops the server, say so clearly. Every request in flight is
// cut off, which the Vite dev proxy reports as "http proxy error ... ECONNRESET".
function crashed(kind) {
  return (err) => {
    console.error(`\n*** Backend stopped: ${kind} ***`);
    console.error(err);
    process.exit(1);
  };
}
process.on('uncaughtException', crashed('uncaught exception'));
process.on('unhandledRejection', crashed('unhandled promise rejection'));

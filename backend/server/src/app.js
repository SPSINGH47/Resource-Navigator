import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { rateLimit } from 'express-rate-limit';
import { requestLogger } from './middleware/requestLogger.js';
import { errorHandler, notFound } from './middleware/errors.js';
import { healthRouter } from './routes/health.js';
import { searchRouter } from './routes/search.js';
import { resourcesRouter } from './routes/resources.js';
import { adminRouter } from './routes/admin.js';
import { createSearchService } from './services/searchService.js';
import { createAbuseGuard } from './middleware/abuseGuard.js';
import { clientKey, proxyGate } from './middleware/proxyGate.js';

/**
 * Builds the Express app. Dependencies are injected so tests can supply fakes.
 * Admin routes are mounted only when an authService is given; without `ai`, search
 * uses the database's full-text matching only.
 * @param {{repository: object, ai?: object, abuseGuard?: object, proxySecret?: string, clientIpHeader?: string, authService?: object, reviewRepository?: object, secureCookies?: boolean, corsOrigins?: string[], maxQueryLength?: number, maxResults?: number, logRequests?: boolean}} deps
 */
export function createApp({
  repository,
  ai,
  abuseGuard = createAbuseGuard(),
  proxySecret,
  clientIpHeader = 'x-vercel-forwarded-for',
  authService,
  reviewRepository,
  secureCookies = false,
  corsOrigins = [],
  maxQueryLength = 500,
  maxResults = 20,
  logRequests = true,
}) {
  const app = express();
  const searchService = createSearchService({ repository, ai, maxResults });

  app.disable('x-powered-by');
  // X-Forwarded-For is never trusted: anyone can write it. The visitor's IP comes from proxyGate.
  app.set('trust proxy', false);
  app.use(helmet());
  app.use(cors({ origin: corsOrigins.length ? corsOrigins : false, credentials: true }));
  app.use(express.json({ limit: '10kb' }));
  app.use(cookieParser());
  if (logRequests) app.use(requestLogger);

  const searchLimiter = rateLimit({
    windowMs: 60_000,
    limit: 30,
    keyGenerator: clientKey,
    // We deliberately ignore X-Forwarded-For (see proxyGate), so don't warn about it.
    validate: { xForwardedForHeader: false },
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: {
      error: { code: 'RATE_LIMITED', message: 'Too many searches. Please wait a minute and try again.' },
    },
  });

  app.use('/health', healthRouter({ repository }));
  app.use('/api', proxyGate({ secret: proxySecret, ipHeader: clientIpHeader }));
  // The IP this API sees for you: lets you confirm after deploying that each visitor is told apart.
  app.get('/api/client-ip', (req, res) => res.json({ ip: req.clientIp }));
  app.use(
    '/api/search',
    searchLimiter,
    searchRouter({ searchService, repository, abuseGuard, maxQueryLength, maxResults }),
  );
  app.use('/api', resourcesRouter({ repository }));
  if (authService) app.use('/api/admin', adminRouter({ authService, secureCookies, reviewRepository }));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response, type NextFunction } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { authSettings, authorizeTool, createBearerAuthMiddleware, mountResourceMetadata, type AuthOptions } from './src/server/auth.ts';
import { loadServerConfig } from './src/server/config.ts';
import { createHustMailMcpServer } from './src/server/mcpServer.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApp(options: AuthOptions = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);

  // Baseline security headers (no X-Frame-Options so iframe preview works cleanly)
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  // Health endpoint — strictly returns service status only, never mailbox details
  app.get('/health', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({ status: 'ok' });
  });

  const settings = authSettings(options.authEnv);
  mountResourceMetadata(app, settings);
  const bearerAuth = createBearerAuthMiddleware(settings, options.getKey);

  app.post('/mcp', bearerAuth, express.json({ limit: '16mb' }), authorizeTool, async (req: Request, res: Response) => {
    const server = createHustMailMcpServer(res.locals.mailScopes);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });

    res.on('close', () => {
      void transport.close();
      void server.close();
    });

    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch {
      if (!res.headersSent) {
        res.status(500).json({
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: 'Internal server error',
          },
          id: null,
        });
      }
    }
  });

  app.get('/mcp', bearerAuth, (_req: Request, res: Response) => {
    res.setHeader('Allow', 'POST');
    res.status(405).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Method not allowed in stateless Streamable HTTP mode. Use POST /mcp.',
      },
      id: null,
    });
  });

  app.delete('/mcp', bearerAuth, (_req: Request, res: Response) => {
    res.setHeader('Allow', 'POST');
    res.status(405).json({
      jsonrpc: '2.0',
      error: {
        code: -32000,
        message: 'Method not allowed in stateless Streamable HTTP mode.',
      },
      id: null,
    });
  });

  // Express error handler — never leak stack traces, credentials, or request payloads
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const isSyntaxError = err instanceof SyntaxError;
    if (!res.headersSent) {
      res.status(isSyntaxError ? 400 : 500).json({
        error: isSyntaxError ? 'INVALID_JSON' : 'INTERNAL_ERROR',
        message: isSyntaxError ? 'Invalid JSON request body.' : 'Request could not be processed.',
      });
    }
  });

  return app;
}

async function mountFrontend(app: express.Express) {
  if (process.env.NODE_ENV === 'production' || process.env.npm_lifecycle_event === 'start') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path === '/mcp' || req.path === '/health') {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
    return;
  }

  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });
  app.use(vite.middlewares);
}

async function startServer() {
  const config = loadServerConfig(process.env);
  const app = createApp();
  await mountFrontend(app);

  app.listen(config.port, config.host, () => {
    // Log only non-sensitive bind details
    console.log(`HUST Mail AI listening on http://${config.host}:${config.port}`);
  });
}

const isDirectExecution =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === __filename;

if (isDirectExecution) {
  startServer().catch(() => {
    console.error('HUST Mail AI failed to start.');
    process.exit(1);
  });
}

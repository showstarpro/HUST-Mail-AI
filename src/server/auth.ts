import type { Express, RequestHandler, Response } from 'express';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

// Trust the operator's configuration only. Do not derive issuer or resource from HTTP headers.
export type AuthSettings = { issuer: string; resource: string; clientId: string; subject: string };
export function authSettings(env: NodeJS.ProcessEnv = process.env): AuthSettings | undefined {
  const issuer = env.HUST_AUTH0_ISSUER?.trim();
  const resource = env.HUST_MCP_RESOURCE?.trim();
  const clientId = env.HUST_AUTH0_CLIENT_ID?.trim();
  const subject = env.HUST_AUTH0_SUB?.trim();
  if (!issuer || !resource || !clientId || !subject || /\s/.test(clientId + subject)) return;
  try {
    const authority = new URL(issuer);
    const audience = new URL(resource);
    if (authority.protocol !== 'https:' || issuer !== authority.origin + '/' ||
        audience.protocol !== 'https:' || resource !== audience.origin + '/mcp') return;
  } catch { return; }
  return { issuer, resource, clientId, subject };
}

export const MAIL_SCOPES = ['mail:read', 'mail:draft', 'mail:send', 'mail:manage', 'mail:delete'] as const;
export type MailScope = typeof MAIL_SCOPES[number];
const toolScopes = new Map<string, MailScope>([
  ['get_profile', 'mail:read'], ['list_folders', 'mail:read'],
  ['search_emails', 'mail:read'], ['read_email', 'mail:read'],
  ['list_attachments', 'mail:read'], ['download_attachment', 'mail:read'],
  ['create_draft', 'mail:draft'],
  ['send_email', 'mail:send'], ['reply_email', 'mail:send'],
  ['mark_email', 'mail:manage'], ['move_email', 'mail:manage'],
  ['copy_email', 'mail:manage'], ['create_folder', 'mail:manage'],
  ['rename_folder', 'mail:manage'],
  ['soft_delete_email', 'mail:delete'], ['permanently_delete_email', 'mail:delete'],
  ['delete_folder', 'mail:delete'],
]);

export function scopeForTool(name: string): MailScope | undefined {
  return toolScopes.get(name);
}

export function mountResourceMetadata(app: Express, settings: AuthSettings | undefined) {
  app.get(['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource'], (_req, res) => {
    if (!settings) return res.status(503).json({ error: 'auth_not_configured' });
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.json({
      resource: settings.resource, authorization_servers: [settings.issuer],
      scopes_supported: MAIL_SCOPES, bearer_methods_supported: ['header'],
    });
  });
}

export interface AuthOptions {
  authEnv?: NodeJS.ProcessEnv;
  getKey?: JWTVerifyGetKey;
}

function challenge(res: Response, status: 401 | 403, error: string, scope?: MailScope) {
  const params = ['resource_metadata="' + res.locals.resourceMetadata + '"'];
  if (error) params.push('error="' + error + '"');
  if (scope) params.push('scope="' + scope + '"');
  res.setHeader('WWW-Authenticate', 'Bearer ' + params.join(', '));
  res.status(status).json({ error: error || 'unauthorized' });
}

export function createBearerAuthMiddleware(settings: AuthSettings | undefined, customKey?: JWTVerifyGetKey): RequestHandler {
  const getKey = settings && (customKey ?? createRemoteJWKSet(new URL('.well-known/jwks.json', settings.issuer), {
    timeoutDuration: 5000, cooldownDuration: 30000, cacheMaxAge: 600000,
  }));
  return async (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!settings || !getKey) {
      res.status(503).json({ error: 'auth_not_configured' });
      return;
    }
    const { issuer, resource, clientId, subject } = settings;
    res.locals.resourceMetadata = new URL('/.well-known/oauth-protected-resource/mcp', resource).href;
    const header = req.headers.authorization;
    const token = /^Bearer +([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i.exec(header ?? '')?.[1];
    if (!token) return challenge(res, 401, header ? 'invalid_token' : '');
    try {
      const { payload } = await jwtVerify(token, getKey, {
        algorithms: ['RS256'], issuer, audience: resource,
        requiredClaims: ['exp', 'iat', 'sub'], clockTolerance: 5,
      });
      const client = payload.azp ?? payload.client_id;
      if (payload.sub !== subject || client !== clientId ||
          (payload.client_id !== undefined && payload.client_id !== clientId) ||
          typeof payload.iat !== 'number' || payload.iat > Date.now() / 1000 + 5) {
        return challenge(res, 401, 'invalid_token');
      }

      // Auth0's permissions array can contain more than the client requested.
      const delegated = new Set(typeof payload.scope === 'string' ? payload.scope.split(' ') : []);
      const scopes = new Set(MAIL_SCOPES.filter(scope => delegated.has(scope)));
      if (!scopes.size) return challenge(res, 403, 'insufficient_scope');
      res.locals.mailScopes = scopes;
    } catch {
      return challenge(res, 401, 'invalid_token');
    }
    next();
  };
}

// Reject unauthorized tool calls before constructing an MCP server or opening a mail connection.
export const authorizeTool: RequestHandler = (req, res, next) => {
  const rpc = req.body;
  if (!rpc || typeof rpc !== 'object' || Array.isArray(rpc)) {
    res.status(400).json({ error: 'invalid_request' });
    return;
  }
  if (rpc.method === 'tools/call') {
    const name = rpc.params?.name;
    const scope = typeof name === 'string' ? scopeForTool(name) : undefined;
    if (!scope || !res.locals.mailScopes?.has(scope)) {
      return challenge(res, 403, 'insufficient_scope', scope);
    }
  }
  next();
};

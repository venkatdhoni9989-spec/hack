import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

function compilePath(pattern) {
  if (!pattern || pattern === '*') {
    return { regex: /^.*$/, keys: [] };
  }
  const keys = [];
  const escaped = pattern
    .split('/')
    .map((segment) => {
      if (segment.startsWith(':')) {
        keys.push(segment.slice(1));
        return '([^/]+)';
      }
      return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  return {
    regex: new RegExp(`^${escaped}/?$`),
    keys,
  };
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      cookies[k] = decodeURIComponent(v);
    } catch {
      cookies[k] = v;
    }
  }
  return cookies;
}

function parseBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'DELETE') {
      return resolve({});
    }
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error('Payload too large');
        err.status = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      if (contentType.includes('application/json') || raw.startsWith('{') || raw.startsWith('[')) {
        try {
          return resolve(JSON.parse(raw));
        } catch {
          const err = new Error('Invalid JSON request body');
          err.status = 400;
          return reject(err);
        }
      }
      return resolve({ raw });
    });
    req.on('error', reject);
  });
}

export function createHttpApp() {
  const middlewares = [];
  const routes = [];
  let staticDir = null;

  function registerRoute(method, pattern, handlers) {
    const { regex, keys } = compilePath(pattern);
    routes.push({ method: method.toUpperCase(), pattern, regex, keys, handlers });
  }

  const app = {
    use(fn) {
      middlewares.push(fn);
    },
    serveStatic(dirPath) {
      staticDir = path.resolve(dirPath);
    },
    get(pattern, ...handlers) {
      registerRoute('GET', pattern, handlers);
    },
    post(pattern, ...handlers) {
      registerRoute('POST', pattern, handlers);
    },
    patch(pattern, ...handlers) {
      registerRoute('PATCH', pattern, handlers);
    },
    put(pattern, ...handlers) {
      registerRoute('PUT', pattern, handlers);
    },
    delete(pattern, ...handlers) {
      registerRoute('DELETE', pattern, handlers);
    },
    async handleRequest(req, res) {
      const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      req.path = urlObj.pathname;
      req.query = Object.fromEntries(urlObj.searchParams.entries());
      req.params = {};
      req.cookies = parseCookies(req.headers.cookie);
      req.ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || '127.0.0.1';

      res.statusCode = 200;
      res.status = (code) => {
        res.statusCode = code;
        return res;
      };
      res.json = (payload) => {
        if (!res.headersSent) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
        }
        res.end(JSON.stringify(payload));
        return res;
      };
      res.send = (text) => {
        if (!res.headersSent) {
          res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        }
        res.end(String(text));
        return res;
      };
      res.setCookie = (name, value, opts = {}) => {
        const parts = [`${name}=${encodeURIComponent(value)}`, `Path=${opts.path || '/'}`];
        if (opts.httpOnly !== false) parts.push('HttpOnly');
        if (opts.sameSite) parts.push(`SameSite=${opts.sameSite}`);
        if (opts.maxAge !== undefined) parts.push(`Max-Age=${opts.maxAge}`);
        const existing = res.getHeader('Set-Cookie');
        const next = Array.isArray(existing) ? [...existing, parts.join('; ')] : existing ? [existing, parts.join('; ')] : [parts.join('; ')];
        res.setHeader('Set-Cookie', next);
      };

      // Security headers
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
      res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

      try {
        req.body = await parseBody(req);

        for (const mw of middlewares) {
          let nextCalled = false;
          await new Promise((resolve, reject) => {
            const next = (err) => {
              nextCalled = true;
              if (err) reject(err);
              else resolve();
            };
            Promise.resolve(mw(req, res, next))
              .then(() => {
                if (!nextCalled && res.writableEnded) resolve();
                else if (!nextCalled && mw.length < 3) resolve();
              })
              .catch(reject);
          });
          if (res.writableEnded) return;
        }

        // Match API routes
        for (const route of routes) {
          if (route.method !== req.method) continue;
          const match = req.path.match(route.regex);
          if (!match) continue;
          const params = {};
          route.keys.forEach((k, idx) => {
            params[k] = decodeURIComponent(match[idx + 1]);
          });
          req.params = params;

          for (const handler of route.handlers) {
            let nextCalled = false;
            await new Promise((resolve, reject) => {
              const next = (err) => {
                nextCalled = true;
                if (err) reject(err);
                else resolve();
              };
              Promise.resolve(handler(req, res, next))
                .then(() => {
                  if (res.writableEnded) resolve();
                  else if (!nextCalled && handler.length < 3) resolve();
                })
                .catch(reject);
            });
            if (res.writableEnded) return;
          }
          return;
        }

        // Static file serving for non-API GET requests
        if (staticDir && req.method === 'GET' && !req.path.startsWith('/api/')) {
          const safeRel = path.normalize(req.path === '/' ? '/index.html' : req.path).replace(/^(\.\.[/\\])+/, '');
          let filePath = path.join(staticDir, safeRel);
          if (!filePath.startsWith(staticDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
            // SPA fallback
            filePath = path.join(staticDir, 'index.html');
          }
          if (fs.existsSync(filePath)) {
            const ext = path.extname(filePath).toLowerCase();
            res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
            fs.createReadStream(filePath).pipe(res);
            return;
          }
        }

        res.status(404).json({ error: 'Not found' });
      } catch (err) {
        const status = err.status || 500;
        if (!res.writableEnded) {
          res.status(status).json({
            error: err.message || 'Internal server error',
            ...(err.code ? { code: err.code } : {}),
          });
        }
      }
    },
    listen(port, host = '127.0.0.1') {
      const server = http.createServer((req, res) => app.handleRequest(req, res));
      return new Promise((resolve) => {
        server.listen(port, host, () => resolve(server));
      });
    },
  };

  return app;
}

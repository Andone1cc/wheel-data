const http = require('http');
const fs = require('fs');
const path = require('path');
const handler = require('./api/data');

const PORT = Number(process.env.PORT || 8000);
const HOST = process.env.HOST || '127.0.0.1';
const ROOT = __dirname;
const DIST_ROOT = path.join(ROOT, 'dist');

process.env.NODE_ENV ||= 'development';
process.env.ACCESS_PASSWORD ||= 'local';
process.env.LOCAL_DATA_FILE ||= path.join(ROOT, '.local-data', 'wheel_data.json');

const CSP = "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; script-src 'self' https://cdnjs.cloudflare.com https://yunhq.sse.com.cn:32042 https://stock.finance.sina.com.cn; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com; font-src 'self' https://fonts.gstatic.com https://cdnjs.cloudflare.com; connect-src 'self' https: http:; img-src 'self' data: https:; worker-src 'self'; manifest-src 'self';";

const SECURITY_HEADERS = {
  'Content-Security-Policy': CSP,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
};

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

function sendFile(res, filePath) {
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(err.code === 'ENOENT' ? 404 : 500, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
      res.end(err.code === 'ENOENT' ? 'Not found' : 'Internal server error');
      return;
    }
    res.writeHead(200, {
      'Content-Type': TYPES[path.extname(filePath)] || 'application/octet-stream',
      ...SECURITY_HEADERS,
    });
    res.end(data);
  });
}

function staticRoot() {
  return fs.existsSync(path.join(DIST_ROOT, 'index.html')) ? DIST_ROOT : ROOT;
}

function decorateResponse(res) {
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (body) => {
    if (!res.headersSent) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(body));
  };
  return res;
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);

    if (url.pathname.startsWith('/api/')) {
      decorateResponse(res);
      await handler(req, res);
      return;
    }

    const root = path.resolve(staticRoot());
    const rootPrefix = root.endsWith(path.sep) ? root : `${root}${path.sep}`;

    if (url.pathname === '/' || url.pathname === '/wheel-dashboard.html') {
      sendFile(res, path.join(root, 'index.html'));
      return;
    }
    if (url.pathname === '/m' || url.pathname === '/m/' || url.pathname === '/crypto' || url.pathname === '/crypto/') {
      sendFile(res, path.join(root, 'm.html'));
      return;
    }

    let decodedPath;
    try {
      decodedPath = decodeURIComponent(url.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
      res.end('Bad request');
      return;
    }
    const filePath = path.resolve(root, `.${decodedPath}`);
    if (filePath !== root && !filePath.startsWith(rootPrefix)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
      res.end('Forbidden');
      return;
    }
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      sendFile(res, filePath);
      return;
    }
    sendFile(res, path.join(root, 'index.html'));
  } catch (err) {
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', ...SECURITY_HEADERS });
    res.end(JSON.stringify({ error: 'Local server failed', detail: err.message }));
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Wheel dashboard running at http://${HOST}:${PORT}`);
  if (process.env.NODE_ENV !== 'production' && process.env.ACCESS_PASSWORD === 'local') {
    console.log('Local dev auth active (default ACCESS_PASSWORD)');
  }
});

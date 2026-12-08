'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { handler: playerStatsHandler } = require('../netlify/functions/player-stats.js');

const FUNCTION_PATH = '/.netlify/functions/player-stats';
const MIME_TYPES = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
  ['.webp', 'image/webp'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.ico', 'image/x-icon'],
  ['.woff2', 'font/woff2'],
]);

function parseRequestTarget(target) {
  if (typeof target !== 'string' || !target || target.length > 8192) return { error: 400 };
  const queryIndex = target.indexOf('?');
  const rawPath = queryIndex === -1 ? target : target.slice(0, queryIndex);
  const queryString = queryIndex === -1 ? '' : target.slice(queryIndex + 1);
  if (!rawPath.startsWith('/') || rawPath.startsWith('//') || /%(?:2f|5c)/i.test(rawPath)) {
    return { error: 400 };
  }

  let pathname;
  try {
    pathname = decodeURIComponent(rawPath);
  } catch {
    return { error: 400 };
  }
  if (
    pathname.startsWith('//')
    || pathname.includes('\\')
    || /[\u0000-\u001f\u007f<>:"|?*]/.test(pathname)
  ) return { error: 400 };

  return { pathname, queryString };
}

function resolveStaticPath(distDirectory, pathname) {
  if (typeof pathname !== 'string' || !pathname.startsWith('/') || pathname === '/') {
    return pathname === '/' ? path.join(path.resolve(distDirectory), 'index.html') : null;
  }

  const segments = pathname.slice(1).split('/');
  if (segments.some((segment) => (
    !segment
    || segment === '.'
    || segment === '..'
    || segment.startsWith('.')
    || /%(?:2e|2f|5c)/i.test(segment)
    || segment.includes('\\')
    || /[<>:"|?*]/.test(segment)
  ))) return null;

  const root = path.resolve(distDirectory);
  const absolutePath = path.resolve(root, ...segments);
  const relativePath = path.relative(root, absolutePath);
  if (
    !relativePath
    || relativePath === '..'
    || relativePath.startsWith(`..${path.sep}`)
    || path.isAbsolute(relativePath)
  ) return null;
  return absolutePath;
}

function sendText(response, statusCode, message, extraHeaders = {}, headOnly = false) {
  const body = `${message}\n`;
  response.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  response.end(headOnly ? undefined : body);
}

function containedPath(root, candidate) {
  const relativePath = path.relative(root, candidate);
  return Boolean(
    relativePath
    && relativePath !== '..'
    && !relativePath.startsWith(`..${path.sep}`)
    && !path.isAbsolute(relativePath),
  );
}

async function serveFunction(request, response, parsedTarget) {
  const queryStringParameters = Object.create(null);
  for (const [key, value] of new URLSearchParams(parsedTarget.queryString)) {
    queryStringParameters[key] = value;
  }

  const result = await playerStatsHandler({
    httpMethod: request.method,
    path: FUNCTION_PATH,
    headers: request.headers,
    queryStringParameters,
    rawUrl: request.url,
  }, {});
  const body = result.body || '';
  response.writeHead(result.statusCode, {
    ...result.headers,
    'Content-Length': Buffer.byteLength(body),
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(request.method === 'HEAD' ? undefined : body);
}

async function serveStatic(request, response, pathname, distDirectory, realDistDirectory) {
  const sendStaticText = (statusCode, message, headers) => (
    sendText(response, statusCode, message, headers, request.method === 'HEAD')
  );
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    sendStaticText(405, 'Дозволено лише GET і HEAD.', { Allow: 'GET, HEAD' });
    return;
  }

  const absolutePath = resolveStaticPath(distDirectory, pathname);
  if (!absolutePath) {
    sendStaticText(404, 'Сторінку не знайдено.');
    return;
  }

  let realPath;
  let fileInfo;
  try {
    realPath = await fs.promises.realpath(absolutePath);
    if (!containedPath(realDistDirectory, realPath)) {
      sendStaticText(404, 'Сторінку не знайдено.');
      return;
    }
    const realRelativePath = path.relative(realDistDirectory, realPath);
    if (realRelativePath.split(path.sep).some((segment) => segment.startsWith('.'))) {
      sendStaticText(404, 'Сторінку не знайдено.');
      return;
    }
    fileInfo = await fs.promises.stat(realPath);
  } catch (error) {
    if (error && ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes(error.code)) {
      sendStaticText(404, 'Сторінку не знайдено.');
      return;
    }
    sendStaticText(500, 'Не вдалося прочитати файл сайту.');
    return;
  }

  if (!fileInfo.isFile()) {
    sendStaticText(404, 'Сторінку не знайдено.');
    return;
  }
  const contentType = MIME_TYPES.get(path.extname(realPath).toLowerCase());
  if (!contentType) {
    sendStaticText(404, 'Сторінку не знайдено.');
    return;
  }

  response.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': fileInfo.size,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  if (request.method === 'HEAD') {
    response.end();
    return;
  }

  try {
    await pipeline(fs.createReadStream(realPath), response);
  } catch {
    if (!response.destroyed) response.destroy();
  }
}

async function handleRequest(request, response, distDirectory, realDistDirectory) {
  const parsedTarget = parseRequestTarget(request.url);
  if (parsedTarget.error) {
    sendText(response, 400, 'Некоректний шлях запиту.', {}, request.method === 'HEAD');
    return;
  }
  if (parsedTarget.pathname === FUNCTION_PATH) {
    try {
      await serveFunction(request, response, parsedTarget);
    } catch {
      sendText(response, 500, 'Не вдалося виконати локальну серверну функцію.', {}, request.method === 'HEAD');
    }
    return;
  }
  await serveStatic(request, response, parsedTarget.pathname, distDirectory, realDistDirectory);
}

function readPort(value) {
  if (value === undefined || value === '') return 5500;
  if (!/^\d+$/.test(value)) return null;
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null;
}

async function startServer() {
  const port = readPort(process.env.PORT);
  if (port === null) {
    console.error('Значення PORT має бути цілим числом від 1 до 65535.');
    process.exitCode = 1;
    return null;
  }

  const distDirectory = path.resolve(__dirname, '..', 'dist');
  let realDistDirectory;
  try {
    const info = await fs.promises.lstat(distDirectory);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error('DIST_NOT_DIRECTORY');
    realDistDirectory = await fs.promises.realpath(distDirectory);
  } catch {
    console.error('Звичайну папку dist/ не знайдено. Спершу виконайте npm run build.');
    process.exitCode = 1;
    return null;
  }

  const server = http.createServer((request, response) => {
    handleRequest(request, response, distDirectory, realDistDirectory).catch(() => {
      if (!response.headersSent) {
        sendText(response, 500, 'Внутрішня помилка локального сервера.', {}, request.method === 'HEAD');
      }
      else if (!response.destroyed) response.destroy();
    });
  });
  server.once('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      const instruction = port === 5500
        ? 'Зупиніть Live Server на 5500'
        : `Зупиніть процес, що використовує порт ${port}`;
      console.error(`Порт ${port} уже зайнятий. ${instruction} або задайте інший PORT.`);
    } else {
      console.error('Не вдалося запустити локальний сервер.');
    }
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`AllStats доступний: http://127.0.0.1:${port}/profile.html`);
  });
  return server;
}

if (require.main === module) {
  startServer();
}

module.exports = { parseRequestTarget, resolveStaticPath };

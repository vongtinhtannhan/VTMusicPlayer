'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const BASE_PORT = 3888;
const PORT_TRIES = 30;
const MAX_DEVICES = 10;
const KEEPALIVE_MS = 25_000;
const PAIR_WINDOW_MS = 5 * 60_000;
const PAIR_MAX_ATTEMPTS = 5;
const EVENT_TICKET_TTL_MS = 30_000;
const MAX_EVENT_TICKETS = 50;

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

function deviceLabel(userAgent = '') {
  const system = /iPhone/.test(userAgent) ? 'iPhone'
    : /iPad/.test(userAgent) ? 'iPad'
      : /Android/.test(userAgent) ? 'Android'
        : /Windows/.test(userAgent) ? 'Windows'
          : /Mac OS X/.test(userAgent) ? 'Mac' : 'Thiết bị';
  const browser = /Zalo/i.test(userAgent) ? 'Zalo'
    : /EdgA?\//.test(userAgent) ? 'Edge'
      : /Chrome|CriOS/.test(userAgent) ? 'Chrome'
        : /Firefox|FxiOS/.test(userAgent) ? 'Firefox'
          : /Safari/.test(userAgent) ? 'Safari' : '';
  return browser ? `${system} · ${browser}` : system;
}

/**
 * LAN remote control for the player.
 *
 * The server runs for as long as the feature is switched on (the setting is stored and the
 * server starts with the app), independent of any dialog. A phone pairs once, by scanning a QR
 * code that carries a one-time-per-session secret or by typing the short code, and then holds
 * its own revocable token. Only hashes of those tokens are stored on disk.
 */
function createWebRemote({ userDataDir, htmlPath, getLocalIp, getState, sendToApp }) {
  const settingsPath = path.join(userDataDir, 'web-remote.json');
  let enabled = false;
  const devices = new Map();
  let server = null;
  let port = BASE_PORT;
  let pairingCode = null;
  let pairingSecret = null;
  let clients = [];
  let keepAlive = null;
  const attempts = new Map();
  // EventSource cannot send an Authorization header. Rather than putting the device token in the
  // /events URL (where it can end up in history or logs), the page trades it for a short-lived,
  // single-use ticket.
  const eventTickets = new Map();

  function load() {
    try {
      const raw = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      enabled = raw.enabled === true;
      for (const entry of Array.isArray(raw.devices) ? raw.devices : []) {
        if (typeof entry?.id !== 'string' || typeof entry.tokenHash !== 'string') continue;
        devices.set(entry.id, {
          id: entry.id,
          tokenHash: entry.tokenHash,
          name: String(entry.name || 'Thiết bị').slice(0, 60),
          pairedAt: Number(entry.pairedAt) || Date.now(),
          lastSeen: null,
        });
      }
    } catch {
      /* first run or unreadable: start with defaults */
    }
  }

  function save() {
    try {
      fs.mkdirSync(userDataDir, { recursive: true });
      fs.writeFileSync(settingsPath, JSON.stringify({
        enabled,
        devices: [...devices.values()].map(({ id, tokenHash, name, pairedAt }) => ({ id, tokenHash, name, pairedAt })),
      }));
    } catch (error) {
      console.warn('[Web Remote] Không lưu được cài đặt:', error);
    }
  }

  function deviceForToken(token) {
    if (typeof token !== 'string' || !token) return null;
    const hash = sha256(token);
    for (const device of devices.values()) {
      if (safeEqual(device.tokenHash, hash)) {
        device.lastSeen = Date.now();
        return device;
      }
    }
    return null;
  }

  function newPairing() {
    pairingCode = crypto.randomInt(0, 100_000_000).toString().padStart(8, '0');
    pairingSecret = crypto.randomBytes(16).toString('hex');
    attempts.clear();
  }

  function sendJson(res, status, body, headers = {}) {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
    res.end(JSON.stringify(body));
  }

  function handlePair(req, res) {
    const address = req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    let attempt = attempts.get(address);
    if (!attempt || now - attempt.startedAt >= PAIR_WINDOW_MS) {
      attempt = { startedAt: now, count: 0 };
      attempts.set(address, attempt);
    }
    if (attempt.count >= PAIR_MAX_ATTEMPTS) {
      sendJson(res, 429, { error: 'Thử lại sau vài phút.' });
      return;
    }
    // Count before reading the body so parallel requests cannot all pass the limit.
    attempt.count++;

    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 512) req.destroy();
    });
    req.on('end', () => {
      let parsed = {};
      try {
        parsed = JSON.parse(body) || {};
      } catch {
        /* treated as a failed attempt below */
      }
      const valid = safeEqual(parsed.secret, pairingSecret) || safeEqual(parsed.code, pairingCode);
      if (!valid) {
        sendJson(res, 401, { error: 'Mã ghép đôi không đúng hoặc đã hết hạn.' });
        return;
      }

      attempts.delete(address);
      const token = crypto.randomBytes(32).toString('hex');
      const device = {
        id: crypto.randomBytes(6).toString('hex'),
        tokenHash: sha256(token),
        name: deviceLabel(req.headers['user-agent']),
        pairedAt: Date.now(),
        lastSeen: Date.now(),
      };
      devices.set(device.id, device);
      while (devices.size > MAX_DEVICES) {
        const oldest = [...devices.values()].sort((a, b) => a.pairedAt - b.pairedAt)[0];
        dropDevice(oldest.id);
      }
      save();
      sendJson(res, 200, { token, deviceId: device.id });
    });
  }

  function handleRequest(req, res) {
    // Anything on the LAN can send any request line; a URL that does not parse must not throw.
    let parsedUrl;
    try {
      parsedUrl = new URL(req.url, 'http://localhost');
    } catch {
      res.writeHead(400);
      res.end('Bad Request');
      return;
    }
    const pathname = parsedUrl.pathname;

    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Origin', `http://${req.headers.host}`);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.writeHead(204);
      res.end();
      return;
    }

    if (pathname === '/' || pathname === '/remote') {
      if (req.method !== 'GET') {
        res.writeHead(405);
        res.end('Method Not Allowed');
        return;
      }
      let html = '<!DOCTYPE html><html><body>VT Remote Loading...</body></html>';
      try {
        html = fs.readFileSync(htmlPath, 'utf-8');
      } catch (error) {
        console.warn('[Web Remote] Không đọc được remote-page.html:', error);
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Cache-Control': 'no-store',
      });
      res.end(html);
      return;
    }

    if (pathname === '/api/pair') {
      if (req.method !== 'POST') {
        res.writeHead(405);
        res.end('Method Not Allowed');
        return;
      }
      handlePair(req, res);
      return;
    }

    if (pathname === '/events') {
      const device = req.method === 'GET' ? redeemEventTicket(parsedUrl.searchParams.get('ticket')) : null;
      if (!device) {
        res.writeHead(401);
        res.end('Unauthorized');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(`retry: 2000\ndata: ${JSON.stringify(getState())}\n\n`);
      const client = { res, deviceId: device.id };
      clients.push(client);
      req.on('close', () => {
        clients = clients.filter((c) => c !== client);
      });
      return;
    }

    if (!pathname.startsWith('/api/')) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    const device = deviceForToken(req.headers.authorization?.replace(/^Bearer\s+/i, ''));
    if (!device) {
      sendJson(res, 401, { error: 'Ghép đôi thiết bị trước.' });
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405);
      res.end('Method Not Allowed');
      return;
    }

    const ok = (extra) => sendJson(res, 200, { ok: true, ...extra });
    const fail = (message) => sendJson(res, 400, { error: message });

    switch (pathname) {
      case '/api/ping':
        ok({ name: device.name });
        return;
      case '/api/events-ticket':
        ok({ ticket: issueEventTicket(device.id) });
        return;
      case '/api/play-pause':
      case '/api/next':
      case '/api/prev':
        sendToApp('global-shortcut', pathname.slice('/api/'.length));
        ok();
        return;
      case '/api/volume': {
        const val = Number(parsedUrl.searchParams.get('val'));
        if (!Number.isFinite(val) || val < 0 || val > 1) return fail('Âm lượng phải nằm trong khoảng 0–1.');
        sendToApp('remote-volume', val);
        ok({ volume: val });
        return;
      }
      case '/api/seek': {
        const sec = Number(parsedUrl.searchParams.get('sec'));
        const { duration } = getState();
        if (!Number.isFinite(sec) || sec < 0 || (duration > 0 && sec > duration)) return fail('Vị trí tua không hợp lệ.');
        sendToApp('remote-seek', sec);
        ok({ seek: sec });
        return;
      }
      default:
        res.writeHead(404);
        res.end('Not Found');
    }
  }

  function start(tryPort = BASE_PORT) {
    if (server) return;
    newPairing();

    const instance = http.createServer(handleRequest);
    server = instance;
    instance.on('error', (err) => {
      if (server === instance) server = null;
      if (err.code === 'EADDRINUSE' && tryPort < BASE_PORT + PORT_TRIES) {
        console.warn(`[Web Remote] Cổng ${tryPort} đang bận, thử cổng ${tryPort + 1}...`);
        start(tryPort + 1);
        return;
      }
      pairingCode = null;
      pairingSecret = null;
      console.error('[Web Remote] Không khởi động được máy chủ:', err);
    });
    instance.listen(tryPort, '0.0.0.0', () => {
      port = tryPort;
      console.log(`[Web Remote] http://${getLocalIp()}:${port}`);
    });
    // Idle proxies and phones drop silent streams; a comment line keeps them alive.
    keepAlive ??= setInterval(() => {
      for (const client of clients) {
        try { client.res.write(': ping\n\n'); } catch { /* closed */ }
      }
    }, KEEPALIVE_MS);
    keepAlive.unref?.();
  }

  function stop() {
    if (keepAlive) clearInterval(keepAlive);
    keepAlive = null;
    for (const client of clients) client.res.end();
    clients = [];
    attempts.clear();
    pairingCode = null;
    pairingSecret = null;
    try {
      server?.close();
    } catch (err) {
      if (err.code !== 'ERR_SERVER_NOT_RUNNING') console.warn('[Web Remote] Lỗi khi đóng máy chủ:', err);
    }
    server = null;
  }

  function issueEventTicket(deviceId) {
    const now = Date.now();
    for (const [ticket, entry] of eventTickets) if (entry.expiresAt <= now) eventTickets.delete(ticket);
    while (eventTickets.size >= MAX_EVENT_TICKETS) eventTickets.delete(eventTickets.keys().next().value);
    const ticket = crypto.randomBytes(24).toString('hex');
    eventTickets.set(ticket, { deviceId, expiresAt: now + EVENT_TICKET_TTL_MS });
    return ticket;
  }

  function redeemEventTicket(ticket) {
    if (typeof ticket !== 'string' || !ticket) return null;
    const entry = eventTickets.get(ticket);
    eventTickets.delete(ticket);
    if (!entry || entry.expiresAt <= Date.now()) return null;
    const device = devices.get(entry.deviceId) ?? null;
    if (device) device.lastSeen = Date.now();
    return device;
  }

  function dropDevice(id) {
    devices.delete(id);
    for (const [ticket, entry] of eventTickets) if (entry.deviceId === id) eventTickets.delete(ticket);
    clients = clients.filter((client) => {
      if (client.deviceId !== id) return true;
      client.res.end();
      return false;
    });
  }

  function snapshot() {
    const running = Boolean(server?.listening);
    const ip = getLocalIp();
    const url = `http://${ip}:${port}`;
    return {
      enabled,
      running,
      ip,
      port,
      url,
      pairUrl: running && pairingSecret ? `${url}/?pair=${pairingSecret}` : null,
      pairingCode: running ? pairingCode : null,
      devices: [...devices.values()]
        .sort((a, b) => b.pairedAt - a.pairedAt)
        .map((device) => ({
          id: device.id,
          name: device.name,
          pairedAt: device.pairedAt,
          lastSeen: device.lastSeen,
          online: clients.some((client) => client.deviceId === device.id),
        })),
    };
  }

  return {
    load,
    snapshot,
    /** Start the server on launch when the user left the remote switched on. */
    startIfEnabled() {
      if (enabled) start();
    },
    stop,
    async setEnabled(value) {
      enabled = Boolean(value);
      save();
      if (!enabled) {
        stop();
        return snapshot();
      }
      start();
      const startedAt = Date.now();
      while (!server?.listening && server && Date.now() - startedAt < 8_000) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      return snapshot();
    },
    rotatePairing() {
      if (server) newPairing();
      return snapshot();
    },
    revokeDevice(id) {
      if (id === 'all') {
        for (const key of [...devices.keys()]) dropDevice(key);
      } else if (typeof id === 'string') {
        dropDevice(id);
      }
      save();
      return snapshot();
    },
    broadcast(state) {
      if (!clients.length) return;
      const payload = `data: ${JSON.stringify(state)}\n\n`;
      for (const client of clients) {
        try { client.res.write(payload); } catch { /* closed */ }
      }
    },
  };
}

module.exports = { createWebRemote };

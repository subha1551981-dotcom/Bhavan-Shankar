/**
 * RESQVISION AI Express Gateway (Port 3000)
 * - Supervises and proxies /api/v1/* to the Python FastAPI backend on a conflict-free local port
 * - Serves server-only @google/genai RESQ AI & executive brief endpoints
 * - Serves Vite dev middleware in development or static dist/ in production
 */

import 'dotenv/config';
import { ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import express, { NextFunction, Request, Response } from 'express';
import { generateAgentBrief, generateGroundedResqAiReply } from './server/gemini.ts';

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// Note: Port 8000 is reserved by the container control-plane API; default FastAPI to 8010 or an ephemeral free port.
let fastApiUrl = process.env.FASTAPI_URL || 'http://127.0.0.1:8010';
let fastApiTarget = new URL(fastApiUrl);

const ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean)
);
if (process.env.APP_URL) {
  ALLOWED_ORIGINS.add(process.env.APP_URL.trim().replace(/\/$/, ''));
}

let fastApiProc: ChildProcess | null = null;

function resolvePythonBin(): string {
  const venvPy = path.resolve(process.cwd(), '.venv/bin/python');
  return fs.existsSync(venvPy) ? venvPy : 'python3';
}

function findAvailablePort(preferredPort = 8010): Promise<number> {
  return new Promise((resolve, reject) => {
    const tester = net.createServer();
    tester.once('error', () => {
      const fallback = net.createServer();
      fallback.once('error', reject);
      fallback.listen(0, '127.0.0.1', () => {
        const addr = fallback.address();
        const port = typeof addr === 'object' && addr ? addr.port : 8011;
        fallback.close(() => resolve(port));
      });
    });
    tester.listen(preferredPort, '127.0.0.1', () => {
      tester.close(() => resolve(preferredPort));
    });
  });
}

async function waitForFastApi(timeoutMs = 20000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${fastApiUrl}/api/v1/health`);
      if (res.ok) {
        const body = (await res.json()) as { service?: string };
        if (body?.service === 'resqvision-backend') {
          return;
        }
      }
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`FastAPI backend failed to become ready at ${fastApiUrl} within timeout.`);
}

async function startFastApiProcess(): Promise<void> {
  if (process.env.SKIP_FASTAPI_SPAWN === 'true') return;
  if (!process.env.FASTAPI_URL) {
    const freePort = await findAvailablePort(8010);
    fastApiUrl = `http://127.0.0.1:${freePort}`;
    fastApiTarget = new URL(fastApiUrl);
  }
  const py = resolvePythonBin();
  const portStr = String(fastApiTarget.port || 8010);
  fastApiProc = spawn(
    py,
    ['-m', 'uvicorn', 'backend.main:app', '--host', '127.0.0.1', '--port', portStr],
    {
      cwd: process.cwd(),
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env },
    }
  );
  fastApiProc.stdout?.on('data', (d) => process.stdout.write(`[fastapi] ${d}`));
  fastApiProc.stderr?.on('data', (d) => process.stderr.write(`[fastapi] ${d}`));
}

const rateBuckets = new Map<string, number[]>();
function checkRateLimit(key: string, maxRequests = 40, windowMs = 60_000): boolean {
  const now = Date.now();
  const bucket = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  if (bucket.length >= maxRequests) return false;
  bucket.push(now);
  rateBuckets.set(key, bucket);
  return true;
}

function proxyToFastApi(req: Request, res: Response): void {
  const options: http.RequestOptions = {
    hostname: fastApiTarget.hostname,
    port: Number(fastApiTarget.port || 8010),
    path: req.originalUrl,
    method: req.method,
    headers: {
      ...req.headers,
      host: fastApiTarget.host,
    },
  };

  const proxyReq = http.request(options, (proxyRes) => {
    res.status(proxyRes.statusCode || 502);
    for (const [k, v] of Object.entries(proxyRes.headers)) {
      if (v !== undefined) res.setHeader(k, v);
    }
    proxyRes.pipe(res);
  });

  proxyReq.on('error', () => {
    if (!res.headersSent) {
      res.status(502).json({ detail: 'Backend analysis service is starting or temporarily unavailable.' });
    }
  });

  req.pipe(proxyReq);
}

function mapGeminiError(err: unknown): { status: number; detail: string; code: string } {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (msg === 'GEMINI_API_KEY_UNCONFIGURED') {
    return {
      status: 503,
      detail: 'RESQ AI language reasoning is unavailable because GEMINI_API_KEY is not configured in server secrets.',
      code: 'GEMINI_UNCONFIGURED',
    };
  }
  const upper = msg.toUpperCase();
  if (upper.includes('API_KEY_INVALID') || upper.includes('UNAUTHENTICATED') || upper.includes('401')) {
    return {
      status: 502,
      detail: 'Gemini API rejected the configured server credentials. Verify GEMINI_API_KEY in server secrets.',
      code: 'GEMINI_AUTH_ERROR',
    };
  }
  if (upper.includes('PERMISSION_DENIED') || upper.includes('403')) {
    return {
      status: 502,
      detail: 'Gemini API permission denied for the active model or key.',
      code: 'GEMINI_PERMISSION_DENIED',
    };
  }
  if (upper.includes('RESOURCE_EXHAUSTED') || upper.includes('429') || upper.includes('QUOTA')) {
    return {
      status: 429,
      detail: 'Gemini API rate limit or quota reached. Please wait a moment and retry.',
      code: 'GEMINI_RATE_LIMITED',
    };
  }
  if (upper.includes('NOT_FOUND') || upper.includes('404')) {
    return {
      status: 502,
      detail: 'Configured Gemini model is unavailable for this API key.',
      code: 'GEMINI_MODEL_NOT_FOUND',
    };
  }
  return {
    status: 502,
    detail: 'RESQ AI reasoning service encountered an upstream error. Please try again.',
    code: 'GEMINI_UPSTREAM_ERROR',
  };
}

export function createGatewayApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');

  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (origin && ALLOWED_ORIGINS.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Stream /api/v1/* directly to FastAPI before express.json() consumes multipart/binary streams
  app.use('/api/v1', proxyToFastApi);

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/services/status', (_req: Request, res: Response) => {
    const geminiConfigured = Boolean((process.env.GEMINI_API_KEY || '').trim());
    const mapsConfigured = Boolean((process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim());
    const geeConfigured = Boolean((process.env.GEE_SERVICE_ACCOUNT_JSON || '').trim());
    res.json({
      gemini: {
        configured: geminiConfigured,
        model: 'gemini-4-hydrogen',
        status: geminiConfigured ? 'ready' : 'unconfigured',
        message: geminiConfigured
          ? 'Gemini reasoning service configured server-side.'
          : 'GEMINI_API_KEY is not configured. Deterministic CV, georeferencing, and geospatial engines remain active.',
      },
      google_maps: {
        configured: mapsConfigured,
        status: mapsConfigured ? 'ready' : 'unconfigured',
        fallback: 'Leaflet + Local GIS',
        message: mapsConfigured
          ? 'Google Maps Platform configured with disaster road-condition overlay.'
          : 'Google Maps Platform is not enabled. Continuing with Leaflet interactive map and local GIS layers.',
      },
      earth_engine: {
        configured: geeConfigured,
        status: geeConfigured ? 'ready' : 'unconfigured',
        fallback: 'Local Satellite & UAV Comparison',
        message: geeConfigured
          ? 'Google Earth Engine satellite connector configured.'
          : 'Google Earth Engine is optional and unconfigured. Using local before/after OpenCV comparison.',
      },
    });
  });

  app.post('/api/resq-ai/chat', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(`resqai:${ip}`, 30)) {
      res.status(429).json({ detail: 'Rate limit exceeded for RESQ AI requests.' });
      return;
    }

    const { incident_id, question, language = 'en', mode = 'chat' } = req.body || {};
    if (typeof incident_id !== 'string' || !incident_id.trim()) {
      res.status(400).json({ detail: 'incident_id is required.' });
      return;
    }
    if (typeof question !== 'string' || !question.trim() || question.length > 1200) {
      res.status(400).json({ detail: 'question must be a non-empty string under 1200 characters.' });
      return;
    }
    const safeLang: 'en' | 'ta' = language === 'ta' ? 'ta' : 'en';
    const safeMode =
      mode === 'response_plan' || mode === 'media_summary' || mode === 'compare_assessments'
        ? mode
        : 'chat';

    try {
      const bundleRes = await fetch(
        `${fastApiUrl}/api/v1/incidents/${encodeURIComponent(incident_id)}/context-bundle`
      );
      if (!bundleRes.ok) {
        res.status(bundleRes.status).json({ detail: 'Unable to load incident data for RESQ AI.' });
        return;
      }
      const incidentBundle = (await bundleRes.json()) as Record<string, unknown>;
      const reply = await generateGroundedResqAiReply({
        question: question.trim(),
        language: safeLang,
        mode: safeMode,
        incidentBundle,
      });
      res.json(reply);
    } catch (err) {
      const mapped = mapGeminiError(err);
      console.error('[resq-ai] chat error:', mapped.code, err instanceof Error ? err.message : 'unknown');
      res.status(mapped.status).json({
        detail: mapped.detail,
        code: mapped.code,
      });
    }
  });

  app.post('/api/gemini/explain-agents', async (req: Request, res: Response) => {
    const ip = req.ip || 'unknown';
    if (!checkRateLimit(`brief:${ip}`, 20)) {
      res.status(429).json({ detail: 'Rate limit exceeded.' });
      return;
    }
    const { incident_id } = req.body || {};
    if (typeof incident_id !== 'string' || !incident_id.trim()) {
      res.status(400).json({ detail: 'incident_id is required.' });
      return;
    }

    try {
      const bundleRes = await fetch(
        `${fastApiUrl}/api/v1/incidents/${encodeURIComponent(incident_id)}/context-bundle`
      );
      if (!bundleRes.ok) {
        res.status(bundleRes.status).json({ detail: 'Incident context not found.' });
        return;
      }
      const bundle = (await bundleRes.json()) as Record<string, unknown>;
      const brief = await generateAgentBrief(bundle);
      res.json(brief);
    } catch (err) {
      const mapped = mapGeminiError(err);
      console.error('[resq-ai] brief error:', mapped.code, err instanceof Error ? err.message : 'unknown');
      res.status(mapped.status).json({
        detail: mapped.detail,
        code: mapped.code,
      });
    }
  });

  return app;
}

async function main(): Promise<void> {
  const app = createGatewayApp();

  await startFastApiProcess();
  const readyPromise = waitForFastApi(25000)
    .then(() => {
      console.log('FastAPI backend ready on', fastApiUrl);
    })
    .catch((err) => {
      console.error('FastAPI backend startup warning:', err);
    });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (!res.headersSent) {
      res.status(500).json({ detail: 'Internal server error.' });
    }
  });

  // Ensure FastAPI is ready before or immediately alongside listening
  await Promise.race([readyPromise, new Promise((r) => setTimeout(r, 3000))]);

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`RESQVISION AI gateway listening on http://0.0.0.0:${PORT} -> FastAPI ${fastApiUrl}`);
  });

  const shutdown = () => {
    server.close();
    if (fastApiProc && !fastApiProc.killed) {
      fastApiProc.kill('SIGTERM');
    }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (process.env.RESQ_NO_LISTEN !== 'true') {
  main().catch((err) => {
    console.error('Failed to start RESQVISION AI gateway:', err);
    if (fastApiProc && !fastApiProc.killed) fastApiProc.kill('SIGTERM');
    process.exit(1);
  });
}

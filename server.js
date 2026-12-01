// server.ts
import "dotenv/config";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import express from "express";

// server/gemini.ts
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
var MODEL_NAME = "gemini-4-hydrogen";
function getClient() {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    throw new Error("GEMINI_API_KEY_UNCONFIGURED");
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build"
      }
    }
  });
}
function validateResqAiPayload(raw, language) {
  if (!raw || typeof raw !== "object") {
    throw new Error("Invalid JSON structure from Gemini");
  }
  const obj = raw;
  if (typeof obj.answer !== "string" || !obj.answer.trim()) {
    throw new Error("Missing answer field in Gemini response");
  }
  return {
    answer: obj.answer.trim(),
    language,
    critical_areas: Array.isArray(obj.critical_areas) ? obj.critical_areas.filter((a) => Boolean(a && typeof a === "object")).map((a) => ({
      zone_name: String(a.zone_name ?? ""),
      priority_level: String(a.priority_level ?? "unknown"),
      reason: String(a.reason ?? "")
    })) : [],
    recommended_resources: Array.isArray(obj.recommended_resources) ? obj.recommended_resources.filter((r) => Boolean(r && typeof r === "object")).map((r) => ({
      resource_name: String(r.resource_name ?? ""),
      quantity: Number(r.quantity ?? 0),
      target_zone: String(r.target_zone ?? ""),
      rationale: String(r.rationale ?? "")
    })) : [],
    citations: Array.isArray(obj.citations) ? obj.citations.map((c) => String(c)) : [],
    missing_data_notices: Array.isArray(obj.missing_data_notices) ? obj.missing_data_notices.map((m) => String(m)) : []
  };
}
function parseGeminiJson(rawText) {
  let cleaned = rawText.trim();
  if (cleaned.startsWith("```")) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  }
  try {
    return JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf("{");
    const lastBrace = cleaned.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw new Error("Malformed JSON returned by Gemini");
  }
}
async function withTransientRetry(fn) {
  const delays = [600, 1400];
  let lastError;
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = (err instanceof Error ? err.message : String(err ?? "")).toUpperCase();
      const isClientError = msg.includes("GEMINI_API_KEY_UNCONFIGURED") || msg.includes("API_KEY_INVALID") || msg.includes("UNAUTHENTICATED") || msg.includes("PERMISSION_DENIED") || msg.includes("401") || msg.includes("403") || msg.includes("404");
      if (isClientError || attempt === delays.length) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, delays[attempt]));
    }
  }
  throw lastError;
}
function compactContextForGemini(bundle) {
  const stripGeom = (items, omitKeys) => Array.isArray(items) ? items.map((item) => {
    if (!item || typeof item !== "object") return item;
    const copy = { ...item };
    for (const key of omitKeys) {
      delete copy[key];
    }
    return copy;
  }) : items;
  return {
    incident: bundle.incident,
    detections_summary: bundle.detections_summary,
    geospatial_summary: bundle.geospatial_summary,
    priority_zones: stripGeom(bundle.priority_zones, ["polygon"]),
    facilities: bundle.facilities,
    roads: stripGeom(bundle.roads, ["coordinates"]),
    flood_zones: stripGeom(bundle.flood_zones, ["polygon"]),
    resources: bundle.resources,
    allocations: bundle.allocations,
    media_assets: bundle.media_assets,
    agent_messages: bundle.agent_messages,
    georef_benchmarks: bundle.georef_benchmarks,
    detections_sample: Array.isArray(bundle.detections_sample) ? bundle.detections_sample.slice(0, 25) : bundle.detections_sample,
    system_telemetry: bundle.system_telemetry
  };
}
async function generateGroundedResqAiReply(params) {
  const ai = getClient();
  const langInstruction = params.language === "ta" ? "Respond primarily in clear, formal Tamil (\u0BA4\u0BAE\u0BBF\u0BB4\u0BCD) while keeping exact English proper nouns, detection IDs, and coordinate figures accurate." : "Respond in clear, concise operational English.";
  const systemInstruction = [
    "You are RESQ AI, the emergency operations intelligence assistant for RESQVISION AI.",
    langInstruction,
    "STRICT GROUNDING RULES:",
    "1. Answer ONLY using facts present in the provided INCIDENT_DATA JSON.",
    "2. NEVER invent victims, casualties, damage counts, coordinates, hospitals, shelters, roads, resources, or deployments.",
    "3. If the user asks about information absent from INCIDENT_DATA (e.g., casualty numbers not recorded, unuploaded sectors, or unavailable external feeds), explicitly state that the data is not present and list it under missing_data_notices.",
    "4. Always distinguish DEMO DATA from real_inference provenance when citing records.",
    "5. Remind operators that human approval is required before any resource dispatch."
  ].join("\n");
  const prompt = JSON.stringify({
    mode: params.mode,
    operator_question: params.question,
    incident_data: compactContextForGemini(params.incidentBundle)
  });
  return withTransientRetry(async () => {
    const response = await ai.models.generateContent({
      model: MODEL_NAME,
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: {
          thinkingLevel: params.mode === "response_plan" ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW
        },
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            answer: { type: Type.STRING, description: "Grounded operational answer." },
            critical_areas: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  zone_name: { type: Type.STRING },
                  priority_level: { type: Type.STRING },
                  reason: { type: Type.STRING }
                },
                required: ["zone_name", "priority_level", "reason"]
              }
            },
            recommended_resources: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  resource_name: { type: Type.STRING },
                  quantity: { type: Type.NUMBER },
                  target_zone: { type: Type.STRING },
                  rationale: { type: Type.STRING }
                },
                required: ["resource_name", "quantity", "target_zone", "rationale"]
              }
            },
            citations: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: "IDs or names of referenced records from incident_data."
            },
            missing_data_notices: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: "Explicit gaps where requested info is missing from incident_data."
            }
          },
          required: ["answer", "critical_areas", "recommended_resources", "citations", "missing_data_notices"]
        }
      }
    });
    const rawText = (response.text ?? "").trim();
    if (!rawText) {
      throw new Error("Empty response text received from Gemini");
    }
    const parsed = parseGeminiJson(rawText);
    return validateResqAiPayload(parsed, params.language);
  });
}
async function generateAgentBrief(incidentBundle) {
  const ai = getClient();
  const contents = JSON.stringify({ incident_data: compactContextForGemini(incidentBundle) });
  return withTransientRetry(async () => {
    const response = await ai.models.generateContent({
      model: MODEL_NAME,
      contents,
      config: {
        systemInstruction: "Summarize the disaster assessment strictly from incident_data. Never fabricate numbers or coordinates. Highlight provenance (demo_data vs real_inference) and human-approval requirements.",
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            executive_summary: { type: Type.STRING },
            damage_explanation: { type: Type.STRING },
            priority_justification: { type: Type.STRING },
            human_approval_reminder: { type: Type.STRING },
            data_provenance_note: { type: Type.STRING }
          },
          required: [
            "executive_summary",
            "damage_explanation",
            "priority_justification",
            "human_approval_reminder",
            "data_provenance_note"
          ]
        }
      }
    });
    const rawText = (response.text ?? "").trim();
    if (!rawText) {
      throw new Error("Empty brief text received from Gemini");
    }
    const parsed = parseGeminiJson(rawText);
    if (!parsed || typeof parsed.executive_summary !== "string") {
      throw new Error("Invalid JSON structure from Gemini brief");
    }
    return {
      executive_summary: String(parsed.executive_summary),
      damage_explanation: String(parsed.damage_explanation ?? ""),
      priority_justification: String(parsed.priority_justification ?? ""),
      human_approval_reminder: String(parsed.human_approval_reminder ?? ""),
      data_provenance_note: String(parsed.data_provenance_note ?? "")
    };
  });
}

// server.ts
var PORT = Number(process.env.PORT || 3e3);
var IS_PROD = process.env.NODE_ENV === "production";
var fastApiUrl = process.env.FASTAPI_URL || "http://127.0.0.1:8010";
var fastApiTarget = new URL(fastApiUrl);
var ALLOWED_ORIGINS = new Set(
  (process.env.ALLOWED_ORIGINS || "http://localhost:3000,http://127.0.0.1:3000").split(",").map((o) => o.trim()).filter(Boolean)
);
if (process.env.APP_URL) {
  ALLOWED_ORIGINS.add(process.env.APP_URL.trim().replace(/\/$/, ""));
}
var fastApiProc = null;
function resolvePythonBin() {
  const venvPy = path.resolve(process.cwd(), ".venv/bin/python");
  return fs.existsSync(venvPy) ? venvPy : "python3";
}
function findAvailablePort(preferredPort = 8010) {
  return new Promise((resolve, reject) => {
    const tester = net.createServer();
    tester.once("error", () => {
      const fallback = net.createServer();
      fallback.once("error", reject);
      fallback.listen(0, "127.0.0.1", () => {
        const addr = fallback.address();
        const port = typeof addr === "object" && addr ? addr.port : 8011;
        fallback.close(() => resolve(port));
      });
    });
    tester.listen(preferredPort, "127.0.0.1", () => {
      tester.close(() => resolve(preferredPort));
    });
  });
}
async function waitForFastApi(timeoutMs = 2e4) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${fastApiUrl}/api/v1/health`);
      if (res.ok) {
        const body = await res.json();
        if (body?.service === "resqvision-backend") {
          return;
        }
      }
    } catch {
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`FastAPI backend failed to become ready at ${fastApiUrl} within timeout.`);
}
async function startFastApiProcess() {
  if (process.env.SKIP_FASTAPI_SPAWN === "true") return;
  if (!process.env.FASTAPI_URL) {
    const freePort = await findAvailablePort(8010);
    fastApiUrl = `http://127.0.0.1:${freePort}`;
    fastApiTarget = new URL(fastApiUrl);
  }
  const py = resolvePythonBin();
  const portStr = String(fastApiTarget.port || 8010);
  fastApiProc = spawn(
    py,
    ["-m", "uvicorn", "backend.main:app", "--host", "127.0.0.1", "--port", portStr],
    {
      cwd: process.cwd(),
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env }
    }
  );
  fastApiProc.stdout?.on("data", (d) => process.stdout.write(`[fastapi] ${d}`));
  fastApiProc.stderr?.on("data", (d) => process.stderr.write(`[fastapi] ${d}`));
}
var rateBuckets = /* @__PURE__ */ new Map();
function checkRateLimit(key, maxRequests = 40, windowMs = 6e4) {
  const now = Date.now();
  const bucket = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  if (bucket.length >= maxRequests) return false;
  bucket.push(now);
  rateBuckets.set(key, bucket);
  return true;
}
function proxyToFastApi(req, res) {
  const options = {
    hostname: fastApiTarget.hostname,
    port: Number(fastApiTarget.port || 8010),
    path: req.originalUrl,
    method: req.method,
    headers: {
      ...req.headers,
      host: fastApiTarget.host
    }
  };
  const proxyReq = http.request(options, (proxyRes) => {
    res.status(proxyRes.statusCode || 502);
    for (const [k, v] of Object.entries(proxyRes.headers)) {
      if (v !== void 0) res.setHeader(k, v);
    }
    proxyRes.pipe(res);
  });
  proxyReq.on("error", () => {
    if (!res.headersSent) {
      res.status(502).json({ detail: "Backend analysis service is starting or temporarily unavailable." });
    }
  });
  req.pipe(proxyReq);
}
function mapGeminiError(err) {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (msg === "GEMINI_API_KEY_UNCONFIGURED") {
    return {
      status: 503,
      detail: "RESQ AI language reasoning is unavailable because GEMINI_API_KEY is not configured in server secrets.",
      code: "GEMINI_UNCONFIGURED"
    };
  }
  const upper = msg.toUpperCase();
  if (upper.includes("API_KEY_INVALID") || upper.includes("UNAUTHENTICATED") || upper.includes("401")) {
    return {
      status: 502,
      detail: "Gemini API rejected the configured server credentials. Verify GEMINI_API_KEY in server secrets.",
      code: "GEMINI_AUTH_ERROR"
    };
  }
  if (upper.includes("PERMISSION_DENIED") || upper.includes("403")) {
    return {
      status: 502,
      detail: "Gemini API permission denied for the active model or key.",
      code: "GEMINI_PERMISSION_DENIED"
    };
  }
  if (upper.includes("RESOURCE_EXHAUSTED") || upper.includes("429") || upper.includes("QUOTA")) {
    return {
      status: 429,
      detail: "Gemini API rate limit or quota reached. Please wait a moment and retry.",
      code: "GEMINI_RATE_LIMITED"
    };
  }
  if (upper.includes("NOT_FOUND") || upper.includes("404")) {
    return {
      status: 502,
      detail: "Configured Gemini model is unavailable for this API key.",
      code: "GEMINI_MODEL_NOT_FOUND"
    };
  }
  return {
    status: 502,
    detail: "RESQ AI reasoning service encountered an upstream error. Please try again.",
    code: "GEMINI_UPSTREAM_ERROR"
  };
}
function createGatewayApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && ALLOWED_ORIGINS.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
    }
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use("/api/v1", proxyToFastApi);
  app.use(express.json({ limit: "1mb" }));
  app.get("/api/services/status", (_req, res) => {
    const geminiConfigured = Boolean((process.env.GEMINI_API_KEY || "").trim());
    const mapsConfigured = Boolean((process.env.VITE_GOOGLE_MAPS_API_KEY || "").trim());
    const geeConfigured = Boolean((process.env.GEE_SERVICE_ACCOUNT_JSON || "").trim());
    res.json({
      gemini: {
        configured: geminiConfigured,
        model: "gemini-4-hydrogen",
        status: geminiConfigured ? "ready" : "unconfigured",
        message: geminiConfigured ? "Gemini reasoning service configured server-side." : "GEMINI_API_KEY is not configured. Deterministic CV, georeferencing, and geospatial engines remain active."
      },
      google_maps: {
        configured: mapsConfigured,
        status: mapsConfigured ? "ready" : "unconfigured",
        fallback: "Leaflet + Local GIS",
        message: mapsConfigured ? "Google Maps Platform configured with disaster road-condition overlay." : "Google Maps Platform is not enabled. Continuing with Leaflet interactive map and local GIS layers."
      },
      earth_engine: {
        configured: geeConfigured,
        status: geeConfigured ? "ready" : "unconfigured",
        fallback: "Local Satellite & UAV Comparison",
        message: geeConfigured ? "Google Earth Engine satellite connector configured." : "Google Earth Engine is optional and unconfigured. Using local before/after OpenCV comparison."
      }
    });
  });
  app.post("/api/resq-ai/chat", async (req, res) => {
    const ip = req.ip || "unknown";
    if (!checkRateLimit(`resqai:${ip}`, 30)) {
      res.status(429).json({ detail: "Rate limit exceeded for RESQ AI requests." });
      return;
    }
    const { incident_id, question, language = "en", mode = "chat" } = req.body || {};
    if (typeof incident_id !== "string" || !incident_id.trim()) {
      res.status(400).json({ detail: "incident_id is required." });
      return;
    }
    if (typeof question !== "string" || !question.trim() || question.length > 1200) {
      res.status(400).json({ detail: "question must be a non-empty string under 1200 characters." });
      return;
    }
    const safeLang = language === "ta" ? "ta" : "en";
    const safeMode = mode === "response_plan" || mode === "media_summary" || mode === "compare_assessments" ? mode : "chat";
    try {
      const bundleRes = await fetch(
        `${fastApiUrl}/api/v1/incidents/${encodeURIComponent(incident_id)}/context-bundle`
      );
      if (!bundleRes.ok) {
        res.status(bundleRes.status).json({ detail: "Unable to load incident data for RESQ AI." });
        return;
      }
      const incidentBundle = await bundleRes.json();
      const reply = await generateGroundedResqAiReply({
        question: question.trim(),
        language: safeLang,
        mode: safeMode,
        incidentBundle
      });
      res.json(reply);
    } catch (err) {
      const mapped = mapGeminiError(err);
      console.error("[resq-ai] chat error:", mapped.code, err instanceof Error ? err.message : "unknown");
      res.status(mapped.status).json({
        detail: mapped.detail,
        code: mapped.code
      });
    }
  });
  app.post("/api/gemini/explain-agents", async (req, res) => {
    const ip = req.ip || "unknown";
    if (!checkRateLimit(`brief:${ip}`, 20)) {
      res.status(429).json({ detail: "Rate limit exceeded." });
      return;
    }
    const { incident_id } = req.body || {};
    if (typeof incident_id !== "string" || !incident_id.trim()) {
      res.status(400).json({ detail: "incident_id is required." });
      return;
    }
    try {
      const bundleRes = await fetch(
        `${fastApiUrl}/api/v1/incidents/${encodeURIComponent(incident_id)}/context-bundle`
      );
      if (!bundleRes.ok) {
        res.status(bundleRes.status).json({ detail: "Incident context not found." });
        return;
      }
      const bundle = await bundleRes.json();
      const brief = await generateAgentBrief(bundle);
      res.json(brief);
    } catch (err) {
      const mapped = mapGeminiError(err);
      console.error("[resq-ai] brief error:", mapped.code, err instanceof Error ? err.message : "unknown");
      res.status(mapped.status).json({
        detail: mapped.detail,
        code: mapped.code
      });
    }
  });
  return app;
}
async function main() {
  const app = createGatewayApp();
  await startFastApiProcess();
  const readyPromise = waitForFastApi(25e3).then(() => {
    console.log("FastAPI backend ready on", fastApiUrl);
  }).catch((err) => {
    console.error("FastAPI backend startup warning:", err);
  });
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }
  app.use((_err, _req, res, _next) => {
    if (!res.headersSent) {
      res.status(500).json({ detail: "Internal server error." });
    }
  });
  await Promise.race([readyPromise, new Promise((r) => setTimeout(r, 3e3))]);
  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`RESQVISION AI gateway listening on http://0.0.0.0:${PORT} -> FastAPI ${fastApiUrl}`);
  });
  const shutdown = () => {
    server.close();
    if (fastApiProc && !fastApiProc.killed) {
      fastApiProc.kill("SIGTERM");
    }
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
if (process.env.RESQ_NO_LISTEN !== "true") {
  main().catch((err) => {
    console.error("Failed to start RESQVISION AI gateway:", err);
    if (fastApiProc && !fastApiProc.killed) fastApiProc.kill("SIGTERM");
    process.exit(1);
  });
}
export {
  createGatewayApp
};

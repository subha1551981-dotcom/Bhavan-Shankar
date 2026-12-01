/**
 * Server-side Gemini reasoning and RESQ AI grounded assistant service.
 * Runs exclusively on the backend; GEMINI_API_KEY is never exposed to browsers.
 */

import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const MODEL_NAME = 'gemini-4-hydrogen';

export interface ResqAiStructuredResponse {
  answer: string;
  language: 'en' | 'ta';
  critical_areas: Array<{
    zone_name: string;
    priority_level: string;
    reason: string;
  }>;
  recommended_resources: Array<{
    resource_name: string;
    quantity: number;
    target_zone: string;
    rationale: string;
  }>;
  citations: string[];
  missing_data_notices: string[];
}

export interface AgentBriefStructuredResponse {
  executive_summary: string;
  damage_explanation: string;
  priority_justification: string;
  human_approval_reminder: string;
  data_provenance_note: string;
}

function getClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_UNCONFIGURED');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function validateResqAiPayload(raw: unknown, language: 'en' | 'ta'): ResqAiStructuredResponse {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid JSON structure from Gemini');
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.answer !== 'string' || !obj.answer.trim()) {
    throw new Error('Missing answer field in Gemini response');
  }
  return {
    answer: obj.answer.trim(),
    language,
    critical_areas: Array.isArray(obj.critical_areas)
      ? obj.critical_areas
          .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
          .map((a) => ({
            zone_name: String(a.zone_name ?? ''),
            priority_level: String(a.priority_level ?? 'unknown'),
            reason: String(a.reason ?? ''),
          }))
      : [],
    recommended_resources: Array.isArray(obj.recommended_resources)
      ? obj.recommended_resources
          .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
          .map((r) => ({
            resource_name: String(r.resource_name ?? ''),
            quantity: Number(r.quantity ?? 0),
            target_zone: String(r.target_zone ?? ''),
            rationale: String(r.rationale ?? ''),
          }))
      : [],
    citations: Array.isArray(obj.citations) ? obj.citations.map((c) => String(c)) : [],
    missing_data_notices: Array.isArray(obj.missing_data_notices)
      ? obj.missing_data_notices.map((m) => String(m))
      : [],
  };
}

function parseGeminiJson(rawText: string): unknown {
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  try {
    return JSON.parse(cleaned);
  } catch {
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    }
    throw new Error('Malformed JSON returned by Gemini');
  }
}

async function withTransientRetry<T>(fn: () => Promise<T>): Promise<T> {
  const delays = [600, 1400];
  let lastError: unknown;
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const msg = (err instanceof Error ? err.message : String(err ?? '')).toUpperCase();
      const isClientError =
        msg.includes('GEMINI_API_KEY_UNCONFIGURED') ||
        msg.includes('API_KEY_INVALID') ||
        msg.includes('UNAUTHENTICATED') ||
        msg.includes('PERMISSION_DENIED') ||
        msg.includes('401') ||
        msg.includes('403') ||
        msg.includes('404');
      if (isClientError || attempt === delays.length) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, delays[attempt]));
    }
  }
  throw lastError;
}

function compactContextForGemini(bundle: Record<string, unknown>): Record<string, unknown> {
  const stripGeom = (items: unknown, omitKeys: string[]) =>
    Array.isArray(items)
      ? items.map((item) => {
          if (!item || typeof item !== 'object') return item;
          const copy = { ...(item as Record<string, unknown>) };
          for (const key of omitKeys) {
            delete copy[key];
          }
          return copy;
        })
      : items;

  return {
    incident: bundle.incident,
    detections_summary: bundle.detections_summary,
    geospatial_summary: bundle.geospatial_summary,
    priority_zones: stripGeom(bundle.priority_zones, ['polygon']),
    facilities: bundle.facilities,
    roads: stripGeom(bundle.roads, ['coordinates']),
    flood_zones: stripGeom(bundle.flood_zones, ['polygon']),
    resources: bundle.resources,
    allocations: bundle.allocations,
    media_assets: bundle.media_assets,
    agent_messages: bundle.agent_messages,
    georef_benchmarks: bundle.georef_benchmarks,
    detections_sample: Array.isArray(bundle.detections_sample)
      ? bundle.detections_sample.slice(0, 25)
      : bundle.detections_sample,
    system_telemetry: bundle.system_telemetry,
  };
}

export async function generateGroundedResqAiReply(params: {
  question: string;
  language: 'en' | 'ta';
  mode: 'chat' | 'response_plan' | 'media_summary' | 'compare_assessments';
  incidentBundle: Record<string, unknown>;
}): Promise<ResqAiStructuredResponse> {
  const ai = getClient();
  const langInstruction =
    params.language === 'ta'
      ? 'Respond primarily in clear, formal Tamil (தமிழ்) while keeping exact English proper nouns, detection IDs, and coordinate figures accurate.'
      : 'Respond in clear, concise operational English.';

  const systemInstruction = [
    'You are RESQ AI, the emergency operations intelligence assistant for RESQVISION AI.',
    langInstruction,
    'STRICT GROUNDING RULES:',
    '1. Answer ONLY using facts present in the provided INCIDENT_DATA JSON.',
    '2. NEVER invent victims, casualties, damage counts, coordinates, hospitals, shelters, roads, resources, or deployments.',
    '3. If the user asks about information absent from INCIDENT_DATA (e.g., casualty numbers not recorded, unuploaded sectors, or unavailable external feeds), explicitly state that the data is not present and list it under missing_data_notices.',
    '4. Always distinguish DEMO DATA from real_inference provenance when citing records.',
    '5. Remind operators that human approval is required before any resource dispatch.',
  ].join('\n');

  const prompt = JSON.stringify({
    mode: params.mode,
    operator_question: params.question,
    incident_data: compactContextForGemini(params.incidentBundle),
  });

  return withTransientRetry(async () => {
    const response = await ai.models.generateContent({
      model: MODEL_NAME,
      contents: prompt,
      config: {
        systemInstruction,
        thinkingConfig: {
          thinkingLevel: params.mode === 'response_plan' ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
        },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            answer: { type: Type.STRING, description: 'Grounded operational answer.' },
            critical_areas: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  zone_name: { type: Type.STRING },
                  priority_level: { type: Type.STRING },
                  reason: { type: Type.STRING },
                },
                required: ['zone_name', 'priority_level', 'reason'],
              },
            },
            recommended_resources: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  resource_name: { type: Type.STRING },
                  quantity: { type: Type.NUMBER },
                  target_zone: { type: Type.STRING },
                  rationale: { type: Type.STRING },
                },
                required: ['resource_name', 'quantity', 'target_zone', 'rationale'],
              },
            },
            citations: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'IDs or names of referenced records from incident_data.',
            },
            missing_data_notices: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Explicit gaps where requested info is missing from incident_data.',
            },
          },
          required: ['answer', 'critical_areas', 'recommended_resources', 'citations', 'missing_data_notices'],
        },
      },
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      throw new Error('Empty response text received from Gemini');
    }
    const parsed = parseGeminiJson(rawText);
    return validateResqAiPayload(parsed, params.language);
  });
}

export async function generateAgentBrief(
  incidentBundle: Record<string, unknown>
): Promise<AgentBriefStructuredResponse> {
  const ai = getClient();
  const contents = JSON.stringify({ incident_data: compactContextForGemini(incidentBundle) });

  return withTransientRetry(async () => {
    const response = await ai.models.generateContent({
      model: MODEL_NAME,
      contents,
      config: {
        systemInstruction:
          'Summarize the disaster assessment strictly from incident_data. Never fabricate numbers or coordinates. Highlight provenance (demo_data vs real_inference) and human-approval requirements.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            executive_summary: { type: Type.STRING },
            damage_explanation: { type: Type.STRING },
            priority_justification: { type: Type.STRING },
            human_approval_reminder: { type: Type.STRING },
            data_provenance_note: { type: Type.STRING },
          },
          required: [
            'executive_summary',
            'damage_explanation',
            'priority_justification',
            'human_approval_reminder',
            'data_provenance_note',
          ],
        },
      },
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      throw new Error('Empty brief text received from Gemini');
    }
    const parsed = parseGeminiJson(rawText) as Record<string, unknown>;
    if (!parsed || typeof parsed.executive_summary !== 'string') {
      throw new Error('Invalid JSON structure from Gemini brief');
    }
    return {
      executive_summary: String(parsed.executive_summary),
      damage_explanation: String(parsed.damage_explanation ?? ''),
      priority_justification: String(parsed.priority_justification ?? ''),
      human_approval_reminder: String(parsed.human_approval_reminder ?? ''),
      data_provenance_note: String(parsed.data_provenance_note ?? ''),
    };
  });
}

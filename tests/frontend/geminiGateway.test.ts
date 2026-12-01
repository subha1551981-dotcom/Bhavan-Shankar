import { describe, expect, it, vi } from 'vitest';

const generateContentMock = vi.fn();

vi.mock('@google/genai', () => {
  return {
    Type: {
      OBJECT: 'OBJECT',
      STRING: 'STRING',
      NUMBER: 'NUMBER',
      ARRAY: 'ARRAY',
    },
    ThinkingLevel: {
      LOW: 'LOW',
      MEDIUM: 'MEDIUM',
      HIGH: 'HIGH',
    },
    GoogleGenAI: class {
      models = {
        generateContent: generateContentMock,
      };
    },
  };
});

import { generateAgentBrief, generateGroundedResqAiReply } from '../../server/gemini';

describe('Server-side RESQ AI Gemini Wrapper', () => {
  it('throws GEMINI_API_KEY_UNCONFIGURED when API key is missing instead of fabricating output', async () => {
    const prev = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;

    await expect(
      generateGroundedResqAiReply({
        question: 'Which sector is critical?',
        language: 'en',
        mode: 'chat',
        incidentBundle: { incident: { id: 'inc-1' } },
      })
    ).rejects.toThrow('GEMINI_API_KEY_UNCONFIGURED');

    if (prev !== undefined) process.env.GEMINI_API_KEY = prev;
  });

  it('validates structured JSON response from Gemini SDK in Tamil', async () => {
    const prev = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'mocked-key';

    generateContentMock.mockResolvedValueOnce({
      text: JSON.stringify({
        answer: 'வேளச்சேரி பகுதி மிக அதிக ஆபத்து நிலையில் உள்ளது.',
        critical_areas: [
          {
            zone_name: 'Sector A · Velachery Basin (DEMO)',
            priority_level: 'critical',
            reason: '1.45m flood depth blocks road access.',
          },
        ],
        recommended_resources: [
          {
            resource_name: 'Inflatable Flood Rescue Boats',
            quantity: 2,
            target_zone: 'Sector A · Velachery Basin (DEMO)',
            rationale: 'Primary road closed.',
          },
        ],
        citations: ['zone-1', 'road-1'],
        missing_data_notices: ['No human casualty count recorded in dataset.'],
      }),
    });

    const reply = await generateGroundedResqAiReply({
      question: 'எந்தப் பகுதி ஆபத்தில் உள்ளது?',
      language: 'ta',
      mode: 'response_plan',
      incidentBundle: { incident: { id: 'inc-chennai-flood-demo' } },
    });

    expect(reply.language).toBe('ta');
    expect(reply.critical_areas[0].priority_level).toBe('critical');
    expect(reply.missing_data_notices).toHaveLength(1);

    if (prev === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prev;
  });

  it('rejects malformed Gemini JSON responses before returning to client', async () => {
    const prev = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'mocked-key';

    generateContentMock
      .mockResolvedValueOnce({
        text: JSON.stringify({ unexpected: 'shape' }),
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({ unexpected: 'shape' }),
      })
      .mockResolvedValueOnce({
        text: JSON.stringify({ unexpected: 'shape' }),
      });

    await expect(
      generateAgentBrief({ incident: { id: 'inc-1' } })
    ).rejects.toThrow(/Invalid JSON structure/);

    if (prev === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prev;
  });

  it('strips markdown JSON code fences if returned by Gemini', async () => {
    const prev = process.env.GEMINI_API_KEY;
    process.env.GEMINI_API_KEY = 'mocked-key';

    generateContentMock.mockResolvedValueOnce({
      text: '```json\n{"answer":"Adyar bridge is blocked.","critical_areas":[],"recommended_resources":[],"citations":["road-1"],"missing_data_notices":[]}\n```',
    });

    const reply = await generateGroundedResqAiReply({
      question: 'Road status?',
      language: 'en',
      mode: 'chat',
      incidentBundle: { incident: { id: 'inc-1' } },
    });

    expect(reply.answer).toBe('Adyar bridge is blocked.');
    expect(reply.citations).toEqual(['road-1']);

    if (prev === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prev;
  });
});

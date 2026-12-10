export async function generateWithGemini({
  config,
  systemPrompt,
  userPrompt,
  history = [],
  simulateFailure = false,
}) {
  if (simulateFailure || config.forceAiFailure) {
    return {
      ok: false,
      unavailable: true,
      error: 'Simulated AI service outage (503 Service Unavailable).',
    };
  }

  if (!config.geminiApiKey) {
    return {
      ok: false,
      unconfigured: true,
      error: 'GEMINI_API_KEY is not configured; using grounded local orchestrator.',
    };
  }

  const endpoint = `${config.geminiEndpoint}/models/${encodeURIComponent(config.geminiModel)}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;

  const contents = [
    ...history.slice(-8).map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: String(m.content || '') }],
    })),
    {
      role: 'user',
      parts: [{ text: userPrompt }],
    },
  ];

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(12000),
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: systemPrompt }],
        },
        contents,
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 450,
        },
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      return {
        ok: false,
        unavailable: true,
        error: `Gemini API returned HTTP ${response.status}${errText ? `: ${errText.slice(0, 140)}` : ''}`,
      };
    }

    const data = await response.json();
    const text = data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('').trim();
    if (!text) {
      return {
        ok: false,
        unavailable: true,
        error: 'Gemini API returned an empty response.',
      };
    }

    return { ok: true, text };
  } catch (err) {
    return {
      ok: false,
      unavailable: true,
      error: err?.message || 'Network error while contacting Gemini API.',
    };
  }
}

type Provider = "openai" | "anthropic" | "azure-foundry" | "gemini" | "openai-compatible";

export type AiModel = {
  id: string;
  label: string;
  description: string;
};

type ProviderConfig = {
  provider: Provider;
  model: string;
  apiKey: string;
  endpoint?: string;
  apiVersion?: string;
};

const timeoutMs = Number(process.env.TESTER_AI_AI_TIMEOUT_MS ?? process.env.TESTER_AI_TIMEOUT_MS ?? 30_000);

function env(name: string) {
  return process.env[name]?.trim() ?? "";
}

function configs(): ProviderConfig[] {
  const sharedModel = env("TESTER_AI_AI_MODEL");
  const result: ProviderConfig[] = [];
  if (env("OPENAI_API_KEY")) result.push({ provider: "openai", model: env("OPENAI_MODEL") || sharedModel || "gpt-4o-mini", apiKey: env("OPENAI_API_KEY"), endpoint: env("OPENAI_BASE_URL") || "https://api.openai.com/v1" });
  if (env("ANTHROPIC_API_KEY")) result.push({ provider: "anthropic", model: env("ANTHROPIC_MODEL") || sharedModel || "claude-3-5-haiku-latest", apiKey: env("ANTHROPIC_API_KEY"), endpoint: env("ANTHROPIC_BASE_URL") || "https://api.anthropic.com" });
  if (env("AZURE_FOUNDRY_API_KEY") && env("AZURE_FOUNDRY_ENDPOINT")) result.push({ provider: "azure-foundry", model: env("AZURE_FOUNDRY_MODEL") || sharedModel || "gpt-4o-mini", apiKey: env("AZURE_FOUNDRY_API_KEY"), endpoint: env("AZURE_FOUNDRY_ENDPOINT"), apiVersion: env("AZURE_FOUNDRY_API_VERSION") || "2024-10-21" });
  if (env("GEMINI_API_KEY")) result.push({ provider: "gemini", model: env("GEMINI_MODEL") || sharedModel || "gemini-2.0-flash", apiKey: env("GEMINI_API_KEY"), endpoint: env("GEMINI_BASE_URL") || "https://generativelanguage.googleapis.com/v1beta" });
  if (env("OPENAI_COMPATIBLE_API_KEY") && env("OPENAI_COMPATIBLE_BASE_URL")) result.push({ provider: "openai-compatible", model: env("OPENAI_COMPATIBLE_MODEL") || sharedModel || "default", apiKey: env("OPENAI_COMPATIBLE_API_KEY"), endpoint: env("OPENAI_COMPATIBLE_BASE_URL") });
  return result;
}

function modelId(config: ProviderConfig) {
  return `${config.provider}:${config.model}`;
}

export function availableModels(): AiModel[] {
  return [
    { id: "local-semantic", label: "Lokalny porównywacz semantyczny", description: "Heurystyczne porównanie bez zewnętrznego API." },
    ...configs().map((config) => ({
      id: modelId(config),
      label: `${config.provider === "azure-foundry" ? "Azure AI Foundry" : config.provider === "openai-compatible" ? "OpenAI-compatible API" : config.provider} · ${config.model}`,
      description: "Zewnętrzna ocena semantyczna skonfigurowana po stronie backendu.",
    })),
  ];
}

function selectedModel(id: string) {
  return configs().find((config) => modelId(config) === id);
}

function prompt(expected: unknown, actual: unknown) {
  return [
    "Porównaj znaczenie dwóch wartości w teście REST API.",
    "Odpowiedz wyłącznie jednym poprawnym JSON-em bez markdownu: {\"passed\":true} albo {\"passed\":false}.",
    `Wartość oczekiwana: ${JSON.stringify(expected)}`,
    `Wartość otrzymana: ${JSON.stringify(actual)}`,
    "passed=true tylko wtedy, gdy wartości oznaczają to samo; nie zgaduj brakujących danych.",
  ].join("\n");
}

async function readJson(response: Response) {
  const text = await response.text();
  if (!response.ok) throw new Error(`Dostawca AI zwrócił HTTP ${response.status}.`);
  try { return JSON.parse(text) as Record<string, unknown>; } catch { throw new Error("Dostawca AI zwrócił niepoprawny JSON."); }
}

function parseDecision(value: unknown) {
  if (typeof value === "boolean") return value;
  if (typeof value !== "string") throw new Error("Dostawca AI nie zwrócił decyzji true/false.");
  const match = value.match(/\{[\s\S]*\}/);
  if (!match) throw new Error("Dostawca AI nie zwrócił decyzji true/false.");
  const parsed = JSON.parse(match[0]) as { passed?: unknown };
  if (typeof parsed.passed !== "boolean") throw new Error("Dostawca AI nie zwrócił decyzji true/false.");
  return parsed.passed;
}

async function openAiCompatible(config: ProviderConfig, input: string) {
  const endpoint = config.provider === "azure-foundry"
    ? `${config.endpoint!.replace(/\/$/, "")}/chat/completions?api-version=${encodeURIComponent(config.apiVersion!)}`
    : `${config.endpoint!.replace(/\/$/, "")}/chat/completions`;
  const headers: Record<string, string> = { "content-type": "application/json", accept: "application/json" };
  if (config.provider === "azure-foundry") headers["api-key"] = config.apiKey;
  else headers.authorization = `Bearer ${config.apiKey}`;
  const response = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify({ model: config.model, temperature: 0, response_format: { type: "json_object" }, messages: [{ role: "system", content: "Jesteś precyzyjnym porównywaczem danych." }, { role: "user", content: input }] }), signal: AbortSignal.timeout(timeoutMs) });
  const body = await readJson(response);
  const choices = Array.isArray(body.choices) ? body.choices : [];
  const content = (choices[0] as { message?: { content?: unknown } } | undefined)?.message?.content;
  return parseDecision(content);
}

async function anthropic(config: ProviderConfig, input: string) {
  const response = await fetch(`${config.endpoint!.replace(/\/$/, "")}/v1/messages`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json", "x-api-key": config.apiKey, "anthropic-version": "2023-06-01" }, body: JSON.stringify({ model: config.model, max_tokens: 80, temperature: 0, system: "Jesteś precyzyjnym porównywaczem danych.", messages: [{ role: "user", content: input }] }), signal: AbortSignal.timeout(timeoutMs) });
  const body = await readJson(response);
  const content = (Array.isArray(body.content) ? body.content[0] : undefined) as { text?: unknown } | undefined;
  return parseDecision(content?.text);
}

async function gemini(config: ProviderConfig, input: string) {
  const endpoint = `${config.endpoint!.replace(/\/$/, "")}/models/${config.model}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
  const response = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ contents: [{ parts: [{ text: input }] }], generationConfig: { temperature: 0, responseMimeType: "application/json" } }), signal: AbortSignal.timeout(timeoutMs) });
  const body = await readJson(response);
  const candidates = Array.isArray(body.candidates) ? body.candidates : [];
  const parts = ((candidates[0] as { content?: { parts?: unknown[] } } | undefined)?.content?.parts ?? []) as { text?: unknown }[];
  return parseDecision(parts[0]?.text);
}

export async function compareWithAi(expected: unknown, actual: unknown, model: string) {
  const config = selectedModel(model);
  if (!config) throw new Error(`Model AI „${model}” nie jest skonfigurowany w backendzie.`);
  const input = prompt(expected, actual);
  if (config.provider === "anthropic") return anthropic(config, input);
  if (config.provider === "gemini") return gemini(config, input);
  return openAiCompatible(config, input);
}

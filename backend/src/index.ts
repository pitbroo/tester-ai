import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { access, readFile } from "node:fs/promises";
import { basename } from "node:path";
import { availableModels, compareWithAi } from "./ai.js";

const port = Number(process.env.TESTER_AI_PORT ?? 4100);
const DEFAULT_TIMEOUT_MS = Number(process.env.TESTER_AI_TIMEOUT_MS ?? 30_000);

type TestCase = Record<string, unknown> & { id: string };

type RunRequest = {
  service: { endpoint: string; method: string };
  cases: TestCase[];
  mappings?: FieldMapping[];
  requestSchema?: unknown;
  concurrency?: number;
  comparisonMode?: "exact" | "hybrid" | "ai";
  aiFields?: string[];
  model?: string;
};

type FieldMapping = { source: string; request: string; response: string; ai?: boolean };

function send(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type",
  });
  response.end(JSON.stringify(body));
}

function safeEndpoint(endpoint: string) {
  const url = new URL(endpoint);
  return `${url.origin}${url.pathname}`;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Nieznany błąd";
}

async function getBody(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function normalized(value: unknown) {
  return String(value ?? "")
    .toLocaleLowerCase("pl-PL")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\bul\.?\b/g, "ulica")
    .replace(/\baleja\b/g, "al.")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function semanticMatch(expected: unknown, actual: unknown) {
  const left = normalized(expected);
  const right = normalized(actual);
  if (left === right) return true;
  const leftTokens = new Set(left.split(" ").filter(Boolean));
  const rightTokens = new Set(right.split(" ").filter(Boolean));
  if (!leftTokens.size || !rightTokens.size) return false;
  const overlap = [...leftTokens].filter((token) => rightTokens.has(token)).length;
  return overlap / Math.max(leftTokens.size, rightTokens.size) >= 0.82;
}

function getResponseValue(payload: unknown, key: string): unknown {
  if (!payload || typeof payload !== "object") return "";
  const record = payload as Record<string, unknown>;
  if (key in record) return record[key];
  if (record.data && typeof record.data === "object" && key in (record.data as Record<string, unknown>)) {
    return (record.data as Record<string, unknown>)[key];
  }
  return key.split(".").reduce<unknown>((value, segment) => value && typeof value === "object" ? (value as Record<string, unknown>)[segment] : "", record);
}

function isFileField(key: string) {
  return /^(plik|file|image|photo|zdjecie|zdjęcie)$/i.test(key);
}

function resolveSchema(value: unknown, values: Record<string, unknown>): unknown {
  if (typeof value === "string") {
    const exact = value.match(/^\{\{\s*([^}]+?)\s*\}\}$/);
    if (exact) return values[exact[1]] ?? "";
    return value.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_match, key: string) => String(values[key] ?? ""));
  }
  if (Array.isArray(value)) return value.map((item) => resolveSchema(item, values));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveSchema(item, values)]));
  return value;
}

async function buildRequest(testCase: TestCase, method: string, schema?: unknown, mappings: FieldMapping[] = []) {
  const values = Object.fromEntries(mappings.map((mapping) => [mapping.request || mapping.source, testCase[mapping.source] ?? ""]));
  const legacyValues = Object.entries(testCase).filter(([key]) => key.toLowerCase() !== "id");
  const payload = schema && typeof schema === "object" ? resolveSchema(schema, values) : Object.fromEntries(legacyValues);
  const payloadRecord = payload && typeof payload === "object" && !Array.isArray(payload) ? payload as Record<string, unknown> : { data: payload };
  const containsFile = Object.entries(payloadRecord).some(([key, value]) => isFileField(key) && typeof value === "string" && value.length > 0);
  const headers: Record<string, string> = { accept: "application/json" };
  const init: RequestInit = { method, headers };

  if (method === "GET") return { init, query: new URLSearchParams(Object.entries(payloadRecord).map(([key, value]) => [key, typeof value === "string" ? value : JSON.stringify(value)])) };
  if (!containsFile) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(payload);
    return { init, query: undefined };
  }

  const form = new FormData();
  for (const [key, value] of Object.entries(payloadRecord)) {
    if (!isFileField(key) || typeof value !== "string" || !value) {
      form.append(key, String(value ?? ""));
      continue;
    }
    await access(value);
    const content = await readFile(value);
    form.append(key, new Blob([content]), basename(value));
  }
  init.body = form;
  return { init, query: undefined };
}

async function runCase(testCase: TestCase, request: RunRequest) {
  const startedAt = performance.now();
  const method = request.service.method.toUpperCase();
  const mappings: FieldMapping[] = request.mappings?.length ? request.mappings : Object.keys(testCase).filter((key) => key.toLowerCase() !== "id").map((field) => ({ source: field, request: field, response: field }));
  const { init, query } = await buildRequest(testCase, method, request.requestSchema, mappings);
  const url = new URL(request.service.endpoint.replace(/\{ID\}/gi, encodeURIComponent(testCase.id)));
  if (query) query.forEach((value, key) => url.searchParams.set(key, value));
  const signal = AbortSignal.timeout(DEFAULT_TIMEOUT_MS);
  console.log(`[testerAI] request: ${method} ${safeEndpoint(url.toString())} (case ${testCase.id})`);
  const response = await fetch(url, { ...init, signal });
  const contentType = response.headers.get("content-type") ?? "";
  const body = contentType.includes("application/json") ? await response.json() : await response.text();
  const aiFields = new Set((request.aiFields ?? []).map((field) => field.toLocaleLowerCase("pl-PL")));
  const selectedModel = request.model ?? "local-semantic";
  const fieldResults = await Promise.all(mappings.map(async (mapping) => {
    const expected = testCase[mapping.source];
    const actual = getResponseValue(body, mapping.source);
    const exact = String(expected ?? "") === String(actual ?? "");
    const canUseAi = Boolean(mapping.ai) || aiFields.has(`${mapping.source}_wynik`.toLocaleLowerCase("pl-PL"));
    const shouldUseAi = selectedModel !== "local-semantic" && (request.comparisonMode === "ai" || (request.comparisonMode === "hybrid" && canUseAi && !exact));
    if (!shouldUseAi) {
      const passed = request.comparisonMode === "ai" ? semanticMatch(expected, actual) : exact;
      return { field: mapping.source, expected, actual, passed, comparedBy: "exact" as const };
    }
    try {
      const passed = await compareWithAi(expected, actual, selectedModel);
      return { field: mapping.source, expected, actual, passed, comparedBy: "ai" as const };
    } catch (error) {
      return { field: mapping.source, expected, actual, passed: false, comparedBy: "ai" as const, error: `Ocena AI nie powiodła się: ${errorMessage(error)}` };
    }
  }));

  const failedFields = fieldResults.filter((field) => !field.passed).map((field) => field.field);
  const error = !response.ok
    ? `Usługa zwróciła HTTP ${response.status}.`
    : failedFields.length ? `Niezgodne pola: ${failedFields.join(", ")}.` : undefined;
  const result = {
    id: testCase.id,
    statusCode: response.status,
    passed: response.ok && fieldResults.every((field) => field.passed),
    timeMs: Math.round(performance.now() - startedAt),
    fields: fieldResults,
    ...(error ? { error } : {}),
  };
  console.log(`[testerAI] response: HTTP ${response.status}, ${result.timeMs} ms, case ${testCase.id}, ${result.passed ? "passed" : "failed"}`);
  if (failedFields.length) console.warn(`[testerAI] comparison failed: case ${testCase.id}, fields: ${failedFields.join(", ")}`);
  return result;
}

async function runWithConcurrency(request: RunRequest) {
  const results: unknown[] = new Array(request.cases.length);
  const limit = Math.min(Math.max(Number(request.concurrency) || 1, 1), 20);
  let index = 0;
  async function worker() {
    while (index < request.cases.length) {
      const current = index++;
      try {
        results[current] = await runCase(request.cases[current], request);
      } catch (error) {
        const message = errorMessage(error);
        console.error(`[testerAI] case failed: ${request.cases[current].id}`, message);
        results[current] = { id: request.cases[current].id, passed: false, timeMs: 0, fields: [], error: message };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, request.cases.length) }, worker));
  return results;
}

const server = createServer(async (request, response) => {
  if (request.method === "OPTIONS") return send(response, 204, {});
  if (request.method === "GET" && request.url === "/api/models") return send(response, 200, { models: availableModels() });
  if (request.method === "POST" && request.url === "/api/test-runs") {
    try {
      const body = (await getBody(request)) as RunRequest;
      if (!body.service?.endpoint || !Array.isArray(body.cases)) return send(response, 400, { error: "Wymagane są: endpoint usługi i lista przypadków." });
      const method = String(body.service.method ?? "").toUpperCase();
      if (!["GET", "POST", "PUT", "PATCH"].includes(method)) return send(response, 400, { error: "Dozwolone metody to GET, POST, PUT i PATCH." });
      const endpoint = new URL(body.service.endpoint);
      if (!["http:", "https:"].includes(endpoint.protocol)) return send(response, 400, { error: "Endpoint musi używać HTTP albo HTTPS." });
      const model = body.model ?? "local-semantic";
      if (!availableModels().some((item) => item.id === model)) return send(response, 400, { error: "Wybrany model AI nie jest skonfigurowany w backendzie." });
      console.log(`[testerAI] test run started: ${body.cases.length} cases, ${method} ${safeEndpoint(body.service.endpoint)}`);
      const results = await runWithConcurrency(body);
      console.log(`[testerAI] test run completed: ${results.filter((result) => (result as { passed?: boolean }).passed).length}/${results.length} passed`);
      return send(response, 200, { model, results });
    } catch (error) {
      const message = errorMessage(error);
      console.error("[testerAI] test run rejected:", message);
      return send(response, 400, { error: message });
    }
  }
  return send(response, 404, { error: "Nie znaleziono zasobu." });
});

server.listen(port, () => console.log(`testerAI backend nasłuchuje na http://localhost:${port}`));

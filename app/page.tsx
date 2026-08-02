"use client";

import { ChangeEvent, DragEvent, useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";

type TestCase = Record<string, string> & { id: string };

type TestResult = {
  id: string;
  fields: RunnerField[];
  status: "Zaliczony" | "Błąd";
  time: number;
  statusCode?: number;
  error?: string;
};

type HistoryRun = {
  id: string;
  date: string;
  service: string;
  model: string;
  total: number;
  passed: number;
  duration: string;
  results?: TestResult[];
  cases?: TestCase[];
  endpoint?: string;
  method?: string;
  comparisonMode?: string;
  aiFields?: string[];
  mappings?: FieldMapping[];
  requestSchema?: string;
};

type AiModel = { id: string; label: string; description?: string };

type RunnerField = { field: string; expected: unknown; actual: unknown; passed: boolean };
type RunnerResult = { id: string; passed: boolean; timeMs: number; statusCode?: number; fields: RunnerField[]; error?: string };
type FieldMapping = { source: string; request: string; response: string; ai: boolean };

const runnerUrl = process.env.NEXT_PUBLIC_TESTER_AI_RUNNER_URL ?? "http://localhost:4100";

const sampleCases: TestCase[] = [
  { id: "1", name: "Leanne Graham", username: "Bret", email: "Sincere@april.biz" },
  { id: "2", name: "Ervin Howell", username: "Antonette", email: "Shanna@melissa.tv" },
  { id: "3", name: "Clementine Bauch", username: "Samantha", email: "Nathan@yesenia.net" },
  { id: "4", name: "Patricia Lebsack", username: "Karianne", email: "Julianne.OConner@kory.org" },
];

function normalizeKey(key: string) {
  return key.trim().toLocaleLowerCase("pl-PL");
}

function getField(testCase: TestCase, names: string[]) {
  const key = Object.keys(testCase).find((item) => names.includes(normalizeKey(item)));
  return key ? String(testCase[key] ?? "") : "";
}

function readCases(rows: Record<string, unknown>[]): TestCase[] {
  return rows
    .map((row, index) => {
      const parsed: TestCase = { id: "" };
      Object.entries(row).forEach(([key, value]) => {
        if (["id", "case_id", "caseid", "test_id"].includes(normalizeKey(key))) return;
        parsed[key] = value === undefined || value === null ? "" : String(value);
      });
      parsed.id = getField(row as TestCase, ["id", "case_id", "caseid", "test_id"]) || `TC-${String(index + 1).padStart(3, "0")}`;
      return parsed;
    })
    .filter((row) => Object.values(row).some(Boolean));
}

function defaultSchema(fields: string[]) {
  return JSON.stringify(Object.fromEntries(fields.map((field) => [field, `{{${field}}}`])), null, 2);
}

export default function Home() {
  const [activeView, setActiveView] = useState<"run" | "history">("run");
  const [serviceName, setServiceName] = useState("JSONPlaceholder — użytkownicy");
  const [endpoint, setEndpoint] = useState("https://jsonplaceholder.typicode.com/users/{ID}");
  const [method, setMethod] = useState("GET");
  const [threads, setThreads] = useState(4);
  const [model, setModel] = useState("local-semantic");
  const [models, setModels] = useState<AiModel[]>([{ id: "local-semantic", label: "Lokalny porównywacz semantyczny" }]);
  const [comparisonMode, setComparisonMode] = useState("hybrid");
  const [cases, setCases] = useState<TestCase[]>(sampleCases);
  const [fileName, setFileName] = useState("przypadki_testowe.xlsx");
  const [results, setResults] = useState<TestResult[]>([]);
  const [history, setHistory] = useState<HistoryRun[]>([]);
  const [isRunning, setIsRunning] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [fieldMappings, setFieldMappings] = useState<FieldMapping[]>(Object.keys(sampleCases[0]).filter((key) => key !== "id").map((field) => ({ source: field, request: field, response: `${field}_wynik`, ai: false })));
  const [requestSchema, setRequestSchema] = useState(() => defaultSchema(Object.keys(sampleCases[0]).filter((key) => key !== "id")));
  const [schemaError, setSchemaError] = useState("");
  const [runnerStatus, setRunnerStatus] = useState<"checking" | "online" | "offline">("checking");
  const [runnerError, setRunnerError] = useState("");
  const [selectedHistoryId, setSelectedHistoryId] = useState<string | null>(null);
  const [showCaseEditor, setShowCaseEditor] = useState(false);

  useEffect(() => {
    const saved = window.localStorage.getItem("tester-ai-history");
    if (!saved) return;
    const timer = window.setTimeout(() => setHistory(JSON.parse(saved) as HistoryRun[]), 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    fetch(`${runnerUrl}/api/models`)
      .then((response) => response.ok ? response.json() : Promise.reject(new Error("Brak modeli")))
      .then((payload: { models: AiModel[] }) => {
        setRunnerStatus("online");
        setRunnerError("");
        if (payload.models?.length) {
          setModels(payload.models);
          setModel((current) => payload.models.some((item) => item.id === current) ? current : payload.models[0].id);
        }
      })
      .catch(() => {
        setRunnerStatus("offline");
        setRunnerError(`Runner nie odpowiada pod adresem ${runnerUrl}. Uruchom aplikację poleceniem „npm run dev”.`);
      });
  }, []);

  const passed = results.filter((result) => result.status === "Zaliczony").length;
  const effectiveness = results.length ? Math.round((passed / results.length) * 100) : 0;
  const averageTime = results.length ? Math.round(results.reduce((sum, result) => sum + result.time, 0) / results.length) : 0;
  const caseFields = useMemo(() => {
    const fields = new Set<string>();
    cases.forEach((item) => Object.keys(item).filter((key) => normalizeKey(key) !== "id").forEach((key) => fields.add(key)));
    return [...fields];
  }, [cases]);
  const aiFields = useMemo(() => fieldMappings.filter((mapping) => mapping.ai).map((mapping) => mapping.response), [fieldMappings]);
  const reportFields = useMemo(() => {
    const fields = new Set<string>();
    results.forEach((result) => result.fields.forEach((field) => fields.add(field.field)));
    return [...fields];
  }, [results]);
  const fieldComparisons = useMemo(() => results.flatMap((result) => result.fields), [results]);
  const overallFieldEffectiveness = fieldComparisons.length ? Math.round((fieldComparisons.filter((field) => field.passed).length / fieldComparisons.length) * 100) : 0;
  const fieldEffectiveness = useMemo(() => reportFields.map((field) => {
    const comparisons = fieldComparisons.filter((item) => item.field === field);
    const passedCount = comparisons.filter((item) => item.passed).length;
    return { field, total: comparisons.length, passed: passedCount, percent: comparisons.length ? Math.round((passedCount / comparisons.length) * 100) : 0 };
  }), [fieldComparisons, reportFields]);
  const selectedHistory = history.find((run) => run.id === selectedHistoryId);
  const selectedHistoryFields = useMemo(() => {
    const fields = new Set<string>();
    selectedHistory?.results?.forEach((result) => result.fields.forEach((field) => fields.add(field.field)));
    return [...fields];
  }, [selectedHistory]);

  function parseFile(file: File) {
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const data = event.target?.result;
        const workbook = XLSX.read(data, { type: file.name.toLowerCase().endsWith(".csv") ? "string" : "array" });
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });
        const parsedCases = readCases(rows);
        if (parsedCases.length) {
          setCases(parsedCases);
          const fields = Object.keys(parsedCases[0]).filter((key) => normalizeKey(key) !== "id");
          setFieldMappings(fields.map((field) => ({ source: field, request: field, response: `${field}_wynik`, ai: false })));
          setRequestSchema(defaultSchema(fields));
          setSchemaError("");
          setFileName(file.name);
          setResults([]);
        }
      } catch {
        window.alert("Nie udało się odczytać pliku. Wybierz plik CSV lub XLSX z wierszem nagłówków.");
      }
    };
    if (file.name.toLowerCase().endsWith(".csv")) reader.readAsText(file);
    else reader.readAsArrayBuffer(file);
  }

  function onFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) parseFile(file);
  }

  function onDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (file) parseFile(file);
  }

  function useSample() {
    setCases(sampleCases);
    const fields = Object.keys(sampleCases[0]).filter((key) => key !== "id");
    setFieldMappings(fields.map((field) => ({ source: field, request: field, response: `${field}_wynik`, ai: false })));
    setRequestSchema(defaultSchema(fields));
    setFileName("przypadki_testowe.xlsx");
    setResults([]);
  }

  async function runTests() {
    if (!cases.length || !endpoint) {
      window.alert("Uzupełnij endpoint usługi przed uruchomieniem testów.");
      return;
    }
    setIsRunning(true);
    setResults([]);
    try {
      const parsedSchema: unknown = JSON.parse(requestSchema);
      if (!parsedSchema || typeof parsedSchema !== "object" || Array.isArray(parsedSchema)) throw new Error("Schema requestu musi być obiektem JSON.");
      setSchemaError("");
      const response = await fetch(`${runnerUrl}/api/test-runs`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ service: { endpoint, method }, cases, mappings: fieldMappings, requestSchema: parsedSchema, concurrency: threads, comparisonMode, aiFields, model }),
      });
      const payload = await response.json() as { results?: RunnerResult[]; error?: string };
      if (!response.ok || !payload.results) throw new Error(payload.error ?? "Runner nie zwrócił wyników.");
      const nextResults = payload.results.map((result): TestResult => {
        return {
          id: result.id,
          fields: result.fields,
          status: result.passed ? "Zaliczony" : "Błąd",
          time: result.timeMs,
          statusCode: result.statusCode,
          error: result.error,
        };
      });
      setResults(nextResults);
      setIsRunning(false);
      const nextHistory: HistoryRun = {
        id: String(Date.now()),
        date: new Intl.DateTimeFormat("pl-PL", { dateStyle: "medium", timeStyle: "short" }).format(new Date()),
        service: serviceName || "Usługa bez nazwy",
        model,
        total: nextResults.length,
        passed: nextResults.filter((result) => result.status === "Zaliczony").length,
        duration: `${Math.max(1, Math.round(nextResults.length / Math.max(threads, 1)))} s`,
        results: nextResults,
        cases,
        endpoint,
        method,
        comparisonMode,
        aiFields,
        mappings: fieldMappings,
        requestSchema,
      };
      const next = [nextHistory, ...history].slice(0, 20);
      setHistory(next);
      window.localStorage.setItem("tester-ai-history", JSON.stringify(next));
    } catch (error) {
      setIsRunning(false);
      if (error instanceof SyntaxError || (error instanceof Error && error.message.includes("Schema requestu"))) setSchemaError(error instanceof Error ? error.message : "Nieprawidłowy JSON schema.");
      const message = error instanceof TypeError && error.message === "Failed to fetch"
        ? `Nie można połączyć się z runnerem (${runnerUrl}). Uruchom „npm run dev” albo „npm run backend:dev” w osobnym terminalu.`
        : error instanceof Error ? error.message : "Nieznany błąd runnera.";
      setRunnerStatus("offline");
      setRunnerError(message);
      window.alert(`Test nie został uruchomiony: ${message}`);
    }
  }

  function updateMapping(index: number, key: "request", value: string) {
    setFieldMappings((current) => current.map((mapping, mappingIndex) => mappingIndex === index ? { ...mapping, [key]: value } : mapping));
  }

  function updateAi(index: number, ai: boolean) {
    setFieldMappings((current) => current.map((mapping, mappingIndex) => mappingIndex === index ? { ...mapping, ai } : mapping));
  }

  function updateCase(caseIndex: number, field: string, value: string) {
    setCases((current) => current.map((testCase, index) => index === caseIndex ? { ...testCase, [field]: value } : testCase));
    setResults([]);
  }

  function restoreHistory(run: HistoryRun) {
    if (!run.cases) return;
    setCases(run.cases);
    setFileName(`przywrócone_${run.date}.xlsx`);
    setServiceName(run.service);
    if (run.endpoint) setEndpoint(run.endpoint);
    if (run.method) setMethod(run.method);
    if (run.comparisonMode) setComparisonMode(run.comparisonMode);
    if (run.mappings) setFieldMappings(run.mappings);
    if (run.requestSchema) setRequestSchema(run.requestSchema);
    setResults([]);
    setShowCaseEditor(true);
    setActiveView("run");
  }

  function downloadExcel() {
    const headings = ["ID", ...reportFields.flatMap((field) => [field, `${field}_wynik`, `${field}_status`]), "Wynik przypadku", "HTTP", "Czas ms", "Błąd"];
    const values = results.map((result) => [result.id, ...reportFields.flatMap((field) => {
      const item = result.fields.find((candidate) => candidate.field === field);
      return [String(item?.expected ?? ""), String(item?.actual ?? ""), item?.passed ? "Zaliczony" : "Błąd"];
    }), result.status, String(result.statusCode ?? ""), String(result.time), result.error ?? ""]);
    const sheet = XLSX.utils.aoa_to_sheet([headings, ...values]);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, "Raport");
    XLSX.writeFile(workbook, "raport-testera-ai.xlsx");
  }

  return (
    <main className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">T</span><span>tester<span>AI</span></span></div>
        <nav className="navigation" aria-label="Główna nawigacja">
          <button className={activeView === "run" ? "nav-item active" : "nav-item"} onClick={() => setActiveView("run")}><span>▣</span> Nowy test</button>
          <button className={activeView === "history" ? "nav-item active" : "nav-item"} onClick={() => setActiveView("history")}><span>◷</span> Historia</button>
        </nav>
        <div className="sidebar-bottom">
          <div className="local-card"><span className="pulse" />Tryb lokalny<br /><small>Wyniki są zapisane w tej przeglądarce.</small></div>
          <button className="help-link">? &nbsp;Jak przygotować plik?</button>
        </div>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div><p className="eyebrow">PROJEKT TESTOWY</p><h1>{activeView === "run" ? "Nowe uruchomienie" : "Historia uruchomień"}</h1></div>
          <div className="topbar-actions"><span className="saved"><span className="check">✓</span> Zapisano lokalnie</span><button className="avatar" aria-label="Profil użytkownika">PB</button></div>
        </header>

        {activeView === "history" ? (
          <section className="history-page">
            <div className="section-heading"><div><p className="eyebrow">OSTATNIE WYKONANIA</p><h2>Historia testów</h2></div><button className="secondary-button" onClick={() => setActiveView("run")}>+ Nowy test</button></div>
            {history.length === 0 ? <div className="empty-state"><span>◷</span><h3>Jeszcze nie uruchomiono testów</h3><p>Po pierwszym uruchomieniu zobaczysz tutaj jego skuteczność, czas i użyty model.</p></div> : <><div className="history-list">{history.map((run) => <article className="history-row" key={run.id}><div><strong>{run.service}</strong><p>{run.date} · {run.model}</p></div><div><span className="history-score">{Math.round((run.passed / run.total) * 100)}%</span><small>skuteczność</small></div><div><strong>{run.passed}/{run.total}</strong><small>zaliczonych</small></div><div><strong>{run.duration}</strong><small>czas trwania</small></div><button className="secondary-button" onClick={() => setSelectedHistoryId(run.id)} disabled={!run.results}>Raport</button></article>)}</div>{selectedHistory && <section className="history-report card"><div className="card-title"><div><p className="eyebrow">RAPORT Z URUCHOMIENIA</p><h3>{selectedHistory.service}</h3><p className="history-report-meta">{selectedHistory.date} · {selectedHistory.comparisonMode ?? "brak danych"} · {selectedHistory.model}</p></div><div className="report-actions"><button className="secondary-button" onClick={() => restoreHistory(selectedHistory)} disabled={!selectedHistory.cases}>Popraw dane i uruchom ponownie</button><button className="secondary-button" onClick={() => setSelectedHistoryId(null)}>Zamknij</button></div></div>{selectedHistory.results ? <div className="table-wrap"><table><thead><tr><th>ID</th>{selectedHistoryFields.map((field) => <th key={field}>{field}<small>{field} / {field}_wynik</small></th>)}<th>Stan</th><th>HTTP / czas</th></tr></thead><tbody>{selectedHistory.results.map((result) => <tr key={result.id}><td><strong>{result.id}</strong></td>{selectedHistoryFields.map((field) => { const item = result.fields.find((candidate) => candidate.field === field); return <td key={field}><span className={item?.passed ? "match" : "mismatch"}>{String(item?.actual ?? "—")} <i>{item?.passed ? "✓" : "×"}</i></span><small className="expected-value">{field}: {String(item?.expected ?? "—")}</small></td>; })}<td><span className={result.status === "Zaliczony" ? "result-pass" : "result-fail"}>{result.status}</span>{result.error && <small className="case-error">{result.error}</small>}</td><td>{result.statusCode ?? "—"} / {result.time} ms</td></tr>)}</tbody></table></div> : <div className="empty-result"><p>Ten zapis pochodzi ze starszej wersji historii i nie zawiera pełnego raportu.</p></div>}</section>}</>}
          </section>
        ) : (
          <>
            <section className="hero-card">
              <div><p className="eyebrow teal">TESTY REST API Z AI</p><h2>Sprawdź odpowiedzi API na prawdziwych danych.</h2><p>Załaduj przypadki, wybierz zasady porównania i uruchom test. Pola AI oceni skonfigurowany model.</p></div>
              <div className="hero-status"><span className="status-dot" />Gotowe do testu</div>
            </section>

            <section className="config-grid">
              <article className="card api-card">
                <div className="card-title"><div><p className="eyebrow">KROK 1</p><h3>Usługa i API</h3></div><span className="chip">OpenAPI / JSON</span></div>
                <label>Nazwa usługi<input value={serviceName} onChange={(event) => setServiceName(event.target.value)} /></label>
                <div className="method-endpoint"><label>Metoda<select value={method} onChange={(event) => setMethod(event.target.value)}><option>POST</option><option>GET</option><option>PUT</option><option>PATCH</option></select></label><label>Endpoint<input value={endpoint} placeholder="https://api.twoja-usluga.pl/v1/verify" onChange={(event) => setEndpoint(event.target.value)} /></label></div>
                <div className="api-note"><span>↗</span><p><strong><code>{"{ID}"}</code> pochodzi z kolumny <code>id</code></strong><br />Rozpoznaję też nagłówki <code>ID</code>, <code>case_id</code>, <code>caseid</code> i <code>test_id</code>. Dla JSONPlaceholder użyj wartości 1–10.</p></div>
              </article>

              <article className="card settings-card">
                <div className="card-title"><div><p className="eyebrow">KROK 2</p><h3>Reguły porównywania</h3></div></div>
                <label>Tryb porównania<select value={comparisonMode} onChange={(event) => setComparisonMode(event.target.value)}><option value="hybrid">Dokładnie → AI, gdy wynik jest różny</option><option value="exact">Tylko dokładne porównanie</option><option value="ai">Full AI dla wszystkich pól</option></select></label>
                <label>Model do pól AI<select value={model} onChange={(event) => setModel(event.target.value)}>{models.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
                <p className="provider-note">Dostawcy z kluczami skonfigurowanymi w backendzie pojawiają się automatycznie. Klucze nie są wysyłane do przeglądarki.</p>
                <label>Liczba równoległych zapytań<div className="thread-control"><input type="range" min="1" max="12" value={threads} onChange={(event) => setThreads(Number(event.target.value))} /><output>{threads}</output></div></label>
              </article>
            </section>

            <section className="card import-card">
              <div className="card-title"><div><p className="eyebrow">KROK 3</p><h3>Przypadki testowe</h3></div><div className="import-actions"><button className="text-button" onClick={() => setShowCaseEditor((current) => !current)}>{showCaseEditor ? "Ukryj edycję" : "Edytuj dane"}</button><button className="text-button" onClick={useSample}>Użyj przykładowych danych</button></div></div>
              <label className={isDragging ? "dropzone dragging" : "dropzone"} onDragOver={(event) => { event.preventDefault(); setIsDragging(true); }} onDragLeave={() => setIsDragging(false)} onDrop={onDrop}>
                <input type="file" accept=".csv,.xlsx,.xls" onChange={onFileChange} />
                <span className="upload-icon">↑</span><strong>{fileName ? fileName : "Upuść plik CSV lub Excel"}</strong><span>{fileName ? `${cases.length} przypadków gotowych do uruchomienia` : "lub wybierz plik z komputera"}</span><em>Wybierz plik</em>
              </label>
              <div className="detected-fields"><span>Wykryte pola:</span>{["ID", ...caseFields.map((field) => aiFields.includes(field) ? `${field} · AI` : field)].map((field) => <b key={field}>{field}</b>)}</div>
            </section>

            {showCaseEditor && <section className="card case-editor"><div className="card-title"><div><p className="eyebrow">EDYCJA DANYCH</p><h3>Popraw dane wejściowe</h3></div><span className="chip">{cases.length} przypadków</span></div><p className="schema-help">Zmiany są zapisywane w bieżącej konfiguracji. Po korekcie uruchom test ponownie, aby uzyskać nowy raport.</p><div className="table-wrap"><table><thead><tr><th>ID</th>{caseFields.map((field) => <th key={field}>{field}</th>)}</tr></thead><tbody>{cases.map((testCase, caseIndex) => <tr key={`${testCase.id}-${caseIndex}`}><td><input aria-label={`ID przypadku ${caseIndex + 1}`} value={testCase.id} onChange={(event) => updateCase(caseIndex, "id", event.target.value)} /></td>{caseFields.map((field) => <td key={field}><input aria-label={`${field} przypadku ${caseIndex + 1}`} value={testCase[field] ?? ""} onChange={(event) => updateCase(caseIndex, field, event.target.value)} /></td>)}</tr>)}</tbody></table></div></section>}

            <section className="card schema-card">
              <div className="card-title"><div><p className="eyebrow">SCHEMA I MAPOWANIE</p><h3>Jak pola z pliku trafiają do API</h3></div><span className="chip">{caseFields.length} pól</span></div>
              <p className="schema-help">Schema poniżej jest wysyłanym body JSON — może mieć dowolne zagnieżdżenia. Użyj <code>{"{{kolumna}}"}</code>, aby wstawić wartość z Excela.</p>
              <label>Schema JSON requestu<textarea className="schema-editor" value={requestSchema} onChange={(event) => setRequestSchema(event.target.value)} spellCheck={false} /></label>
              {schemaError && <p className="schema-error">{schemaError}</p>}
              <div className="mapping-table"><div className="mapping-head"><span>Kolumna w pliku</span><span>Placeholder w schema</span><span>Pole odpowiedzi</span><span>AI</span></div>{fieldMappings.map((mapping, index) => <div className="mapping-row" key={`${mapping.source}-${index}`}><strong>{mapping.source}</strong><input aria-label={`Placeholder requestu ${mapping.source}`} value={mapping.request} onChange={(event) => updateMapping(index, "request", event.target.value)} /><span className="response-name">{mapping.response}</span><input type="checkbox" aria-label={`AI dla ${mapping.source}`} checked={mapping.ai} onChange={(event) => updateAi(index, event.target.checked)} /></div>)}</div>
              {fieldMappings.length === 0 && <p className="mapping-empty">Wczytaj plik, aby zobaczyć jego schema i mapowanie.</p>}
            </section>

            <section className="run-bar"><div><strong>{cases.length} przypadków</strong><span> · maks. {threads} równoległe zapytania</span>{runnerStatus === "offline" && <small className="runner-error">{runnerError}</small>}</div><button className="run-button" onClick={runTests} disabled={isRunning || !cases.length}>{isRunning ? "Testowanie…" : "▶ Uruchom testy"}</button></section>

            <section className="results-section">
              <div className="results-header"><div><p className="eyebrow">WYNIKI URUCHOMIENIA</p><h2>{isRunning ? "Trwa porównywanie odpowiedzi…" : results.length ? "Raport testów" : "Wyniki pojawią się tutaj"}</h2></div>{results.length > 0 && <div className="report-actions"><button className="secondary-button" onClick={() => setShowDetails(!showDetails)}>{showDetails ? "Ukryj szczegóły" : "Szczegóły"}</button><button className="secondary-button" onClick={downloadExcel}>↓ Excel</button><button className="secondary-button" onClick={() => window.print()}>↓ PDF</button></div>}</div>
              {results.length > 0 ? <>
                <div className="stats-grid"><article><span>Skuteczność przypadków</span><strong>{effectiveness}%</strong><small>{passed} z {results.length} przypadków</small></article><article><span>Skuteczność wszystkich pól</span><strong>{overallFieldEffectiveness}%</strong><small>{fieldComparisons.filter((field) => field.passed).length} z {fieldComparisons.length} porównań</small></article><article><span>Tryb porównania</span><strong>{comparisonMode}</strong><small>dla {reportFields.length} pól</small></article><article><span>Pola AI</span><strong>{aiFields.length || 0}</strong><small>{model}</small></article><article><span>Średni czas</span><strong>{averageTime} ms</strong><small>na zapytanie</small></article></div>
                <section className="field-effectiveness" aria-label="Skuteczność według pola"><div><strong>Skuteczność według pola</strong><small>Odsetek zaliczonych porównań danego pola we wszystkich przypadkach.</small></div><div className="field-score-list">{fieldEffectiveness.map((item) => <div className="field-score" key={item.field}><span>{item.field}</span><div className="field-score-track" aria-label={`${item.field}: ${item.percent}%`}><i style={{ width: `${item.percent}%` }} /></div><strong>{item.percent}%</strong><small>{item.passed}/{item.total}</small></div>)}</div></section>
                <div className="table-wrap"><table><thead><tr><th>ID</th>{reportFields.map((field) => <th key={field}>{field} <small>{field} / {field}_wynik</small></th>)}<th>Stan</th>{showDetails && <th>HTTP / czas</th>}</tr></thead><tbody>{results.map((result) => <tr key={result.id}><td><strong>{result.id}</strong></td>{reportFields.map((field) => { const item = result.fields.find((candidate) => candidate.field === field); return <td key={field}><span className={item?.passed ? "match" : "mismatch"}>{String(item?.actual ?? "—")} <i>{item?.passed ? "✓" : "×"}</i></span><small className="expected-value">{field}: {String(item?.expected ?? "—")}</small></td>; })}<td><span className={result.status === "Zaliczony" ? "result-pass" : "result-fail"}>{result.status === "Zaliczony" ? "✓" : "!"} {result.status}</span>{result.error && <small className="case-error">{result.error}</small>}</td>{showDetails && <td>{result.statusCode ?? "—"} / {result.time} ms</td>}</tr>)}</tbody></table></div>
              </> : <div className="empty-result"><span>◌</span><p>Ustaw konfigurację i uruchom testy, aby zobaczyć raport.</p></div>}
            </section>
          </>
        )}
      </section>
    </main>
  );
}

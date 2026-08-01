# testerAI — kontrakt pracy dla agentów

Ten plik jest instrukcją wykonawczą dla agentów AI pracujących nad tym repozytorium (Codex, Claude Code i podobne). Jego celem jest szybkie i bezpieczne wdrażanie zmian bez psucia kontraktów między frontendem, runnerem i zewnętrznym API.

## 1. Cel produktu

testerAI automatycznie sprawdza odpowiedzi jednej usługi REST dla wielu przypadków z CSV/XLSX.

1. Użytkownik wybiera usługę (ręcznie, z OpenAPI lub własnego JSON).
2. Użytkownik importuje przypadki testowe.
3. Backend buduje requesty, w kontrolowanej równoległości wywołuje API i porównuje odpowiedzi.
4. Wynik każdego pola i całego przypadku jest binarny: `true` / `false`.
5. UI pokazuje raport, skuteczność, model użyty do oceny i historię lokalną.

Miara nadrzędna: **skuteczność i wiarygodność testu są ważniejsze niż skrócenie implementacji lub efekt wizualny**.

Aktualne wymagania biznesowe znajdują się w `spec-start.MD`. W razie sprzeczności stosuj kolejność:

1. najnowsza konkretna decyzja użytkownika;
2. ten plik (kontrakty i zasady implementacji);
3. `spec-start.MD`;
4. istniejący kod.

Nie zmieniaj wymagań milcząco. Jeśli nowa decyzja zmienia kontrakt API, format importu lub sposób porównania, aktualizuj równocześnie ten plik i `spec-start.MD`.

## 2. Stan repozytorium i granice odpowiedzialności

| Obszar | Lokalizacja | Odpowiedzialność |
| --- | --- | --- |
| UI | `app/page.tsx`, `app/globals.css` | konfiguracja uruchomienia, import CSV/XLSX, prezentacja raportu, eksport i historia przeglądarki |
| UI shell | `app/layout.tsx` | metadane i wspólny layout |
| Runner | `backend/src/index.ts` | API modeli, kolejka testów, requesty HTTP, odczyt plików, porównywanie |
| Spec produktu | `spec-start.MD` | ustalony zakres MVP |
| Testy strony | `tests/` | testy build/render, gdy są zgodne z aktualnym produktem |
| Hosting UI | `.openai/hosting.json` | konfiguracja hostingu strony, nie konfiguracja runnera |

Aktualny runner to osobny proces Node (`npm run backend:dev`, domyślnie port `4100`). Frontend domyślnie komunikuje się z `http://localhost:4100`.

### Krytyczna zasada środowiskowa

`localhost` w przeglądarce użytkownika oznacza jego komputer. Wdrożony frontend **nie może** korzystać z lokalnego runnera bez świadomie zaprojektowanego połączenia. Dopóki nie powstanie wdrażalny backend/proxy, funkcja uruchamiania testów jest wspierana wyłącznie lokalnie. Nie deklaruj pełnej gotowości wdrożonej aplikacji, jeśli UI nadal wskazuje na `localhost`.

## 3. Niezmienniki domenowe

### Przypadki testowe

- Kanoniczna kolumna identyfikatora to `id`. Import może zaakceptować `ID`, `case_id`, `caseid` i `test_id`, ale powinien znormalizować je do `id` i nie wysyłać duplikatu do API testowanej usługi.
- Pozostałe nagłówki są nazwami pól requestu oraz oczekiwanych pól odpowiedzi.
- Domyślne mapowanie jest po identycznej nazwie pola; odpowiedź może zawierać pole bezpośrednio albo w obiekcie `data`.
- Wartość w polu plikowym jest ścieżką dostępną **dla procesu backendu**, a nie dla przeglądarki.
- Format CSV/XLSX nie zawiera sekretów (tokenów, kluczy API, haseł).

### Definicja usługi

- Jedna sesja testowa dotyczy jednej usługi.
- Obsługiwane źródła definicji: OpenAPI JSON lub własny JSON. Import definicji musi tylko wybrać metodę, endpoint i opcjonalne mapowanie — nie może nadpisywać danych przypadków bez potwierdzonej reguły.
- Metoda i endpoint muszą być walidowane przed wysłaniem. Dopuszczone metody MVP: `GET`, `POST`, `PUT`, `PATCH`.
- Endpoint może zawierać placeholder `{ID}` (bez względu na wielkość liter); runner zastępuje go wartością kanonicznego pola `id` danego przypadku przed wysłaniem requestu.

### Pola AI i porównanie

- Lista pól ocenianych znaczeniowo jest częścią konfiguracji uruchomienia (`aiFields`), nie heurystyką opartą o nazwę kolumny. UI ma pokazywać i pozwalać zmienić tę listę.
- `exact`: każde pole porównuj dokładnie.
- `hybrid`: porównaj dokładnie, a po niezgodności użyj oceny AI tylko dla pól z `aiFields`.
- `ai`: użyj oceny AI dla wszystkich pól.
- Wynik pola ma `passed: boolean` i `comparedBy: "exact" | "ai"`; wynik przypadku jest `true` wyłącznie wtedy, gdy odpowiedź HTTP jest poprawna i każde wymagane pole przeszło porównanie.
- Model wybierany w UI może pochodzić wyłącznie z `GET /api/models`, czyli z konfiguracji backendu. Klucz modelu nigdy nie trafia do UI ani do pliku importu.
- Obecny `local-semantic` jest porównywaczem heurystycznym, **nie modelem LLM**. Nie przedstawiaj go jako rzeczywistej oceny AI. Integrację dostawcy LLM wprowadzaj za adapterem i z timeoutem, błędami oraz śladem użytego modelu.

### Pliki lokalne

- Plik przekazuj jako `multipart/form-data`, gdy występuje skonfigurowane pole plikowe.
- Przed odczytem zweryfikuj, że ścieżka należy do katalogu dozwolonego przez konfigurację (np. `TESTER_AI_FILES_ROOT`), jest plikiem zwykłym i mieści się w limicie rozmiaru.
- Nie odczytuj dowolnej ścieżki wskazanej przez CSV. Nie zapisuj zawartości plików, pełnych ścieżek ani danych wrażliwych w historii lub logach.

### Historia i raport

- Historia jest lokalna (`localStorage`) do czasu dodania trwałego storage.
- Każde uruchomienie zapisuje co najmniej: datę, usługę, liczbę przypadków, liczbę zaliczonych, skuteczność, czas, tryb porównania i identyfikator modelu.
- Raport oraz eksport muszą być dynamiczne: kolumny wynikowe wynikają z zaimportowanych pól. Nie wolno ograniczać raportu do `PESEL` i `adres`.
- Eksport zawiera wartości oczekiwane i otrzymane, wynik pola, wynik przypadku, status HTTP, czas oraz model.

## 4. Kontrakty HTTP runnera

### `GET /api/models`

Odpowiedź `200`:

```json
{
  "models": [
    {
      "id": "local-semantic",
      "label": "Lokalny porównywacz semantyczny",
      "description": "..."
    }
  ]
}
```

### `POST /api/test-runs`

Minimalny request:

```json
{
  "service": { "endpoint": "https://api.example.test/v1/verify", "method": "POST" },
  "cases": [{ "id": "TC-001", "pesel": "90010112345", "adres": "ul. Chmielna 73" }],
  "requestSchema": { "person": { "pesel": "{{pesel}}", "address": "{{adres}}" } },
  "mappings": [{ "source": "adres", "request": "adres", "response": "adres_wynik", "ai": true }],
  "concurrency": 4,
  "comparisonMode": "hybrid",
  "aiFields": ["adres"],
  "model": "local-semantic"
}
```

`requestSchema` jest schematem/template body JSON. Może zawierać obiekty i tablice; placeholder `{{nazwa_kolumny}}` jest zastępowany wartością z przypadku. `mappings` jest opcjonalne dla zgodności wstecznej. Gdy występuje, `source` wskazuje kolumnę, `request` nazwę placeholdera w schema, a otrzymana wartość jest odczytywana z pola API o nazwie `source` (obsługiwane jest też zagnieżdżenie po kropce, np. `address.city`). Kolumna raportu z tą wartością ma nazwę `<source>_wynik`. `ai: true` oznacza pole przeznaczone do oceny semantycznej.

Minimalna odpowiedź `200`:

```json
{
  "model": "local-semantic",
  "results": [
    {
      "id": "TC-001",
      "statusCode": 200,
      "passed": true,
      "timeMs": 123,
      "fields": [
        {
          "field": "adres",
          "expected": "ul. Chmielna 73",
          "actual": "Chmielna 73, Warszawa",
          "passed": true,
          "comparedBy": "ai"
        }
      ]
    }
  ]
}
```

Zachowuj kolejność wejściowych przypadków w `results`. Limit współbieżności wynosi 1–20. Błąd pojedynczego przypadku musi zwrócić wynik z `passed: false` i tekstem `error`; nie może przerwać pozostałych przypadków.

## 5. Kolejność rozwoju

Realizuj poniższe pozycje w tej kolejności, chyba że użytkownik wskaże inaczej:

1. Ujednolicenie kontraktów: normalizacja `id`, dynamiczna lista pól AI, dynamiczny raport i eksport.
2. Bezpieczeństwo runnera: allowlista katalogu plików, limity, walidacja URL/metody i kontrola SSRF odpowiednia dla docelowego środowiska.
3. Sterowanie przebiegiem: identyfikator uruchomienia, stan (`queued/running/cancelled/completed`), anulowanie, ponowienie błędów, wznowienie.
4. Import OpenAPI/własnego JSON z czytelną walidacją i wyborem operacji.
5. Adapter rzeczywistego dostawcy AI skonfigurowany wyłącznie po backendzie.
6. Wdrożalna topologia backendu; dopiero wtedy połączenie hostowanego UI z runnerem.

Nie buduj trwałej bazy, logowania ani obsługi wielu usług w jednej sesji, jeśli nie są potrzebne dla bieżącej zmiany.

## 6. Procedura implementacji dla każdego zadania

1. Przeczytaj `AGENTS.md`, `spec-start.MD` oraz tylko te pliki kodu, których dotyczy zmiana.
2. Określ, czy zmiana dotyczy UI, kontraktu runnera, bezpieczeństwa, formatu importu czy infrastruktury. Przy zmianie kontraktu zmień backend i frontend w jednym zadaniu.
3. Zachowaj zgodność wsteczną albo dodaj jawną migrację/komunikat błędu. Nigdy nie zmieniaj po cichu znaczenia istniejącego pola.
4. Zaimplementuj najmniejszą kompletną zmianę. Preferuj funkcje czyste, typy TypeScript i małe moduły zamiast rozbudowy jednego komponentu.
5. Dodaj lub zaktualizuj test adekwatny do ryzyka. Testy startera, które opisują usunięty skeleton, należy zastąpić testami rzeczywistego produktu — nie utrzymuj ich tylko po to, by przechodziły.
6. Uruchom co najmniej `npm run build`. Dla zmian runnera uruchom także kontrolny request do `/api/models` oraz test `POST /api/test-runs` wobec kontrolnej usługi.
7. W podsumowaniu podaj: co się zmieniło, jak zostało sprawdzone, znane ograniczenia i następny istotny krok.

## 7. Standard jakości i bezpieczeństwa

- Nie dodawaj `any`, gdy można opisać kontrakt typem.
- Nie przekazuj sekretów, lokalnych ścieżek ani pełnych odpowiedzi API do UI, historii lub logów bez wyraźnej potrzeby.
- Ustawiaj timeout dla requestów zewnętrznych; błąd sieciowy ma być wynikiem przypadku, nie awarią całej serii.
- Nie ufaj OpenAPI, CSV/XLSX ani odpowiedzi API: waliduj format i ogranicz wielkość danych.
- Nie wprowadzaj nowej zależności, jeśli wystarcza standardowa biblioteka lub istniejąca zależność.
- Nie modyfikuj `.openai/hosting.json`, D1 ani plików infrastruktury przy zmianie wyłącznie lokalnego runnera bez uzasadnienia.
- Zachowaj interfejs po polsku, chyba że użytkownik zażąda inaczej.

## 8. Definicja gotowości

Zmiana jest gotowa dopiero, gdy:

- realizuje jeden opisany przypadek użytkownika od wejścia do widocznego wyniku;
- zachowuje powyższe niezmienniki i kontrakty;
- błąd jest zrozumiały dla użytkownika, a dane pozostałych przypadków nie są tracone;
- build przechodzi, a krytyczna ścieżka zmiany została sprawdzona;
- dokumentacja kontraktu jest aktualna, jeżeli zmienił się format danych, endpoint lub konfiguracja.

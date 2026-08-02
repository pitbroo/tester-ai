# Specyfikacja startowa — testerAI

## Cel

Webowa aplikacja do automatycznego testowania REST API. Użytkownik dostarcza definicję jednej usługi oraz plik z przypadkami testowymi. Aplikacja równolegle wysyła zapytania, porównuje odpowiedzi i generuje raport.

## Zakres pierwszej wersji

- Jedno monorepo w TypeScript/JavaScript.
- Brak logowania użytkowników.
- Konfiguracja jednej usługi w ramach pojedynczej sesji testowej.
- Definicja usługi przekazana jako OpenAPI albo przykładowy własny JSON.
- Import przypadków z CSV i Excel (`.xlsx`).
- Po imporcie UI pokazuje kolumny oraz jawne mapowanie. Użytkownik definiuje schema/template JSON requestu (także zagnieżdżony), a placeholdery `{{kolumna}}` są uzupełniane danymi z pliku. Wartość odpowiedzi jest odczytywana z pola API o nazwie kolumny (może być zagnieżdżone, np. `address.city`), a kolumna raportu z wartością otrzymaną ma nazwę `<kolumna>_wynik`; mapowanie może wskazać pola oceniane AI.
- Pola wejściowe są automatycznie dopasowywane do requestu i odpowiedzi po takiej samej nazwie.
- W kolumnie może występować lokalna ścieżka do pliku. Docelowo backend aplikacji pobiera plik z tej ścieżki i dodaje go do zapytania.
- Konfigurowana liczba równoległych zapytań do zewnętrznej usługi.
- Endpoint może używać placeholdera `{ID}` dla wartości z kanonicznej kolumny `id`; runner podstawia go osobno dla każdego przypadku.

## Porównywanie odpowiedzi

- Zwykłe pola: dokładne porównanie wartości.
- Pola oznaczone jako AI: porównanie znaczeniowe przez model skonfigurowany po stronie backendu.
- Model użytkownik wybiera na froncie wyłącznie z listy dostępnej w konfiguracji backendu.
- Runner obsługuje wymienne adaptery OpenAI, Anthropic, Azure AI Foundry, Gemini oraz dowolny endpoint kompatybilny z API OpenAI. Klucze są wyłącznie zmiennymi środowiskowymi backendu i nigdy nie trafiają do UI, historii ani pliku importu.
- Wynik dla pola: `true` albo `false`.
- Wynik dla całego przypadku: `true`, gdy wszystkie wymagane pola są zaliczone; w przeciwnym razie `false`.
- Tryby porównania:
  - dokładny,
  - hybrydowy: najpierw dokładnie, a przy niezgodności ocena AI,
  - full AI: ocena AI dla wszystkich pól.

## Format danych testowych

Minimalna kolumna: `ID`.

Przykładowe kolumny: `PESEL`, `adres`, `opis`, `plik`.

- `adres` i `opis` mogą być oznaczone jako pola AI w definicji testu.
- `plik` przechowuje lokalizację pliku na dysku dostępną dla backendu.

## Raport i historia

- Tabela wyników pokazuje wartość oczekiwaną oraz wartość zwróconą obok siebie, np. `pesel` / `pesel_wynik`, `adres` / `adres_wynik`.
- Raport zawiera wynik pola, wynik przypadku, czas odpowiedzi i status.
- Kluczowa statystyka: skuteczność testów.
- Raport można pobrać jako Excel/CSV i PDF.
- Historia uruchomień jest na początku przechowywana lokalnie, razem z datą, usługą, skutecznością, czasem oraz użytym modelem.

## Do realizacji w warstwie backendu

- Bezpieczne odczytywanie plików wskazanych ścieżką lokalną. Pierwszy runner obsługuje pola `plik`, `file`, `image`, `photo`, `zdjecie` i `zdjęcie` jako `multipart/form-data`.
- Parsowanie OpenAPI lub własnego JSON i budowanie requestów.
- Wysyłanie requestów z limitem współbieżności, timeoutami, możliwością zatrzymania, wznowienia i ponowienia nieudanych przypadków.
- Udostępnienie skonfigurowanych modeli AI dla frontendu i wykonanie oceny `true` / `false`.

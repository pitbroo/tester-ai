# JSONPlaceholder — przypadki testowe

Ten katalog zawiera przykładowy plik Excel do uruchomienia w testerAI.

- Endpoint: `https://jsonplaceholder.typicode.com/users/{ID}`
- Metoda: `GET`
- Przypadki: identyfikatory `1`–`10`
- Pola porównywane dokładnie: `name`, `username`, `email`, `phone`, `website`
- W pliku celowo zmieniono kilka wartości oczekiwanych, aby zasymulować błędy odpowiedzi.

W UI ustaw powyższy endpoint i metodę `GET`, a następnie zaimportuj `jsonplaceholder-users.xlsx`. Runner podstawia wartość z kolumny `id` w miejsce `{ID}`. Wiersz `id` nie jest wysyłany jako parametr query ani jako pole body.

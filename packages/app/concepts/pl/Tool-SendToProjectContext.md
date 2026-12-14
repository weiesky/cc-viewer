# SendToProjectContext

Odczytaj to, co polecenie `/send-to-project` zebrało o bieżącym folderze i projekcie docelowym, aby sesja mogła na tym działać. Tylko odczyt i dostępne wyłącznie w turze, w której uruchomiono polecenie.

## Kiedy używać

- W turze uruchomionej przez `/send-to-project`, aby zobaczyć zebrany kontekst folderu/projektu, który użytkownik chce przekazać innemu projektowi

## Aktywacja

- Ograniczone poleceniem: rejestrowane tylko na turę, w której użytkownik uruchomił `/send-to-project`; wywołanie gdzie indziej jest odrzucane.

## Parametry

- Brak wymaganych parametrów; zwraca kontekst już zebrany przez polecenie.

## Uwagi

- Treść jest zwracana raz — przechwyć z wyniku to, czego potrzebujesz, zamiast liczyć na ponowne odczytanie później w sesji.
- Narzędzie czyta kontekst, a niczego nie wysyła; faktycznego przekazania dokonuje sam przepływ polecenia.

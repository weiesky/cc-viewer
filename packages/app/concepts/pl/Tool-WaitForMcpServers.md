# WaitForMcpServers

Poczekaj na serwery MCP, które wciąż się łączą, aby ich narzędzia stały się dostępne, zanim przejdziesz dalej. Istnieje dla sesji z wyłączonym wyszukiwaniem narzędzi — przy włączonym wyszukiwaniu narzędzi odroczone ładowanie samo obsługuje późno pojawiające się serwery.

## Kiedy używać

- Sesja z wyłączonym wyszukiwaniem narzędzi potrzebuje narzędzi serwera MCP, a serwer wciąż się łączył, gdy sesja się zaczynała
- Chcesz zablokować się, aż wszystkie oczekujące połączenia MCP się rozstrzygną, zamiast ponieść porażkę z powodu brakującego narzędzia

## Aktywacja

- Obecne tylko przy wyłączonym wyszukiwaniu narzędzi — wyszukiwanie narzędzi jest domyślnie włączone, więc to narzędzie pojawia się w sesjach, gdzie `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` utrzymuje wyszukiwanie wyłączone lub `ENABLE_TOOL_SEARCH` jest ustawione na off.
- Bez znaczenia, gdy nie skonfigurowano żadnych serwerów MCP.

## Parametry

- Brak wymaganych parametrów. Opcjonalne pola (np. limit czasu oczekiwania) opisuje schemat wskazywany w twojej sesji.

## Uwagi

- Przy włączonym wyszukiwaniu narzędzi (domyślnie) użyj `ToolSearch` — odroczone narzędzia pojawiają się na żądanie, bez blokowania.
- Jeśli serwer nie może się połączyć, czekanie tego nie naprawi; sprawdź konfigurację serwera i wyjście statusu `/mcp`.

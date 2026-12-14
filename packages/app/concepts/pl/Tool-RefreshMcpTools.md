# RefreshMcpTools

Ponownie odpytaj listy narzędzi podłączonych serwerów MCP i zastosuj zmiany — narzędzia, które serwer dodał, usunął lub zmienił nazwę od początku sesji.

## Kiedy używać

- Serwer MCP został (ponownie) wdrożony w trakcie sesji ze zmienionym zestawem narzędzi i potrzebujesz nowych definicji
- Narzędzia serwera wyglądają na nieaktualne — wywołania kończą się błędem "unknown tool" lub błędami nieaktualnych parametrów

## Aktywacja

- Wyłączone domyślnie; wymaga `CLAUDE_CODE_ENABLE_REFRESH_MCP_TOOLS=1` i co najmniej jednego podłączonego serwera MCP.
- Wymaga Claude Code ≥ 2.1.211.

## Parametry

- Brak wymaganych parametrów; odświeżenie dotyczy podłączonych serwerów. Opcjonalne pola zakresu opisuje schemat wskazywany w twojej sesji.

## Uwagi

- Odświeżenie ponownie odczytuje *definicje* narzędzi; nie ponownie podłącza martwego serwera ani nie uwierzytelnia ponownie wygasłych poświadczeń.
- Po odświeżeniu wcześniej pobrane schematy mogą być nieaktualne — wywołuj narzędzia według ich zaktualizowanych definicji.

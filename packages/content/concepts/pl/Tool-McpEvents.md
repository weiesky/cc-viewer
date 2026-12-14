# McpEvents

Wyświetl typy zdarzeń oferowane przez podłączony serwer MCP i zasubskrybuj jedno z nich, aby serwer wypychał zdarzenia do sesji, zamiast żebyś odpytywał jego narzędzia.

## Kiedy używać

- Serwer MCP ogłasza zdarzenia (zmiany plików, wiadomości, postęp), a ty chcesz reagować na nie na bieżąco
- W przeciwnym razie odpytujesz narzędzie MCP w pętli, czekając na zmianę stanu

## Aktywacja

- Eksperymentalne i domyślnie wyłączone; kontrolowane zmienną środowiskową `CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS` (obecne w binarce 2.1.346; nie jest publicznie udokumentowane).
- Wymaga podłączonego serwera MCP, który faktycznie udostępnia typy zdarzeń.

## Parametry

- Opisane przez schemat wskazywany w twojej sesji; spodziewaj się sposobu na wyświetlenie typów zdarzeń serwera oraz subskrypcję/odsubskrybowanie wybranego.

## Uwagi

- Subskrypcje dostarczają zdarzenia jako powiadomienia sesji; odsubskrybuj, gdy interesujący cię warunek minął.
- Nie każdy serwer MCP oferuje zdarzenia — najpierw wyświetl listę, potem subskrybuj, a gdy lista jest pusta, wróć do odpytywania.

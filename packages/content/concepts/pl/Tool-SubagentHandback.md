# SubagentHandback

Dostarcz końcowy raport subagenta do rozmowy, która odbiera jego wynik. W trybie auto tak lokalny subagent przekazuje swój wniosek z powrotem do rozmowy nadrzędnej.

## Kiedy używać

- Wewnątrz subagenta działającego w trybie auto, gdy jego praca jest zakończona, a końcowe podsumowanie musi dotrzeć do odbierającej rozmowy

## Aktywacja

- Domyślnie włączone w trybie auto dla lokalnych subagentów uruchomionych przez `Agent` (z wyłączeniem forków).
- Wyłącz przez `CLAUDE_CODE_DISABLE_SUBAGENT_HANDBACK`.
- Wymaga Claude Code ≥ 2.1.271.

## Parametry

- Opisane przez schemat wskazywany w twojej sesji; spodziewaj się pola z tekstem końcowego raportu/podsumowania.

## Uwagi

- Handback to krok *dostarczenia*, nie dodatkowa praca: skomponuj raport, którego potrzebuje rodzic (wnioski, ścieżki plików, zastrzeżenia), i przekaż go raz.
- Sforkowane subagenty nie wykonują handbacku — ich kontekst wraca do rodzica bezpośrednio.

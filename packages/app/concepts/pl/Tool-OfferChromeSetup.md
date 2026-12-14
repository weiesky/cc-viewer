# OfferChromeSetup

Poproś użytkownika o zainstalowanie rozszerzenia Claude in Chrome, gdy zadanie wymaga przeglądarki, a żadna nie jest podłączona. Zwraca informację, czy użytkownik podłączył rozszerzenie, czy odmówił.

## Kiedy używać

- Zadanie wymaga sterowania przeglądarką (rozszerzenie Claude in Chrome), a nie wykryto połączenia z przeglądarką

## Aktywacja

- Warunkowe: oferowane w sesjach interaktywnych, gdy pojawi się zadanie wymagające przeglądarki, a rozszerzenie nie jest wykryte — najwyżej raz na sesję.

## Parametry

- Brak wymaganych parametrów; treść oferty i przepływ są wbudowane. Opcjonalne pola opisuje schemat wskazywany w twojej sesji.

## Uwagi

- Wynik to `connected` lub `not_now` — uszanuj odmowę i znajdź ścieżkę bez przeglądarki, zamiast pytać ponownie.
- Ponieważ odpala się najwyżej raz na sesję, oferuj tylko wtedy, gdy przeglądarka jest naprawdę potrzebna.

# DeferredToolPlaceholder

Zarezerwowany placeholder, który utrzymuje aktywne odroczone ładowanie narzędzi. Jego własny opis mówi wprost: nigdy nie wywołuj tego narzędzia.

## Kiedy używać

- Nigdy. Istnieje po to, by środowisko mogło utrzymać podłączony mechanizm odroczonych narzędzi; nie pełni żadnej funkcji skierowanej do użytkownika.

## Aktywacja

- Obecny zawsze, gdy aktywne jest odroczone ładowanie narzędzi — czyli domyślnie, ponieważ wyszukiwanie narzędzi jest domyślnie włączone.
- Brak dedykowanej flagi; znika, gdy wyszukiwanie narzędzi jest wyłączone.

## Parametry

- Żaden, którego warto by użyć — narzędzie jest placeholderem i nie wolno go wywoływać.

## Uwagi

- Jeśli potrzebujesz odroczonego narzędzia, pobierz jego prawdziwy schemat przez `ToolSearch` i wywołaj tamto narzędzie — nigdy nie kieruj przez ten placeholder.
- Widok tej nazwy na liście narzędzi jest normalny i oczekiwany; to szczegół implementacji odroczonego ładowania, a nie możliwość.

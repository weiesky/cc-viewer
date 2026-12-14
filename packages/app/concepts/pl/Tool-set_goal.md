# set_goal

Ustaw cel sesji: warunek zatrzymania weryfikowany przez osobny ewaluator. Claude najpierw pyta użytkownika, chyba że własne słowa użytkownika już zażądały celu.

## Kiedy używać

- Użytkownik prosi Claude'a o pracę, dopóki nie zajdzie weryfikowalny warunek ("kontynuuj, aż testy przejdą")
- Długi autonomiczny przebieg potrzebuje obiektywnego kryterium ukończenia

## Aktywacja

- Wymaga, aby `/goal` był dostępny: zaufanie do obszaru roboczego i hooki muszą być włączone; niedostępne, gdy `disableAllHooks` ma wartość true lub ustawiono `allowManagedHooksOnly`.
- Nieużywane w kontekstach agenta (subagenta).
- Zmieniono nazwę z `ProposeGoal` w najnowszych wersjach (typ wejściowy SDK nadal nazywa się `ProposeGoalInput`); nazwa to lowercase snake_case.

## Parametry

- Tekst celu/warunku oraz to, czy wymagane jest zatwierdzenie użytkownika — zobacz schemat wskazywany w twojej sesji. Odtwarzaj zachowanie udokumentowane dla `ProposeGoal`, jego poprzednika.

## Uwagi

- Warunek sprawdza osobny ewaluator, więc formułuj go obiektywnie — "wszystkie testy przechodzą" działa, "kod jest dobry" nie.
- Cele, o które użytkownik nie prosił, wymagają jego zatwierdzenia, zanim zaczną obowiązywać.
- Poprzednik: [ProposeGoal](Tool-ProposeGoal.md) — ten sam mechanizm celu sesji pod jego poprzednią nazwą.

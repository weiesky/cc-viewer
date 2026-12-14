# ShowOnboardingRolePicker

Wyrenderuj klikalny rząd chipów wyboru roli podczas onboardingu Cowork, pozwalając użytkownikowi wybrać rolę, która kształtuje jego przepływ onboardingu.

## Kiedy używać

- Tylko wewnątrz przepływu onboardingu Cowork, gdy użytkownik musi wybrać rolę, aby kontynuować

## Aktywacja

- Ograniczone do sesji onboardingu Cowork; zestaw pokazywanych ról definiuje klient.
- Wyłączone w zwykłych sesjach terminala i wszędzie indziej.

## Parametry

- Opisane przez schemat wskazywany w twojej sesji; sama lista ról pochodzi od klienta, nie od modelu.

## Uwagi

- To narzędzie renderowania UI: jego wynikiem jest wybór chipa przez użytkownika, a nie dane, które pobierasz.
- Poza przepływem onboardingu w ogóle nie jest rejestrowane — nie oczekuj go w zwykłej sesji.

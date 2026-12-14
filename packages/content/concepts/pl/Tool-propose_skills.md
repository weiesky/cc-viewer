# propose_skills

Pokaż użytkownikowi kartę przeglądu skilli, które Claude proponuje zapisać na jego koncie claude.ai — zazwyczaj skilli właśnie utworzonych lub dopracowanych w sesji. Użytkownik wybiera, które zachować.

## Kiedy używać

- W sesji utworzono jeden lub więcej skilli i są gotowe do zapisania na koncie użytkownika
- Użytkownik poprosił o utrwalenie przepływu pracy jako skilla wielokrotnego użytku

## Aktywacja

- Tylko w niektórych sesjach chmurowych (np. chmurowych sesjach Cowork); wyłączone w zwykłych sesjach terminala i u dostawców zewnętrznych.

## Parametry

- Opisane przez schemat wskazywany w twojej sesji; spodziewaj się listy proponowanych skilli (nazwy i treści) do wyrenderowania na karcie przeglądu.

## Uwagi

- Nazwa narzędzia to lowercase snake_case — `propose_skills`, nie `ProposeSkills`. Zachowaj dokładny zapis przy sięganiu do niego.
- Karta jest propozycją: nic nie zostaje zapisane, dopóki użytkownik nie zaakceptuje wpisów na niej.

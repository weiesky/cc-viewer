# OfferChromeSetup

Bed brugeren om at installere Claude in Chrome-udvidelsen, når en opgave har brug for en browser, men ingen er tilsluttet. Returnerer, om brugeren tilsluttede udvidelsen eller afslog.

## Hvornår skal den bruges

- En opgave kræver browserstyring (Claude in Chrome-udvidelsen), og der registreres ingen browserforbindelse

## Aktivering

- Betinget: tilbydes i interaktive sessioner, når en browserkrævende opgave opstår, og udvidelsen ikke registreres — højst én gang pr. session.

## Parametre

- Ingen påkrævede parametre; tilbudsteksten og forløbet er indbygget. Valgfrie felter beskrives af det schema, der annonceres i din session.

## Noter

- Resultatet er `connected` eller `not_now` — respektér et afslag, og find en ikke-browserbaseret vej i stedet for at spørge igen.
- Fordi det højst udløses én gang pr. session, bør du kun tilbyde det, når en browser virkelig er påkrævet.

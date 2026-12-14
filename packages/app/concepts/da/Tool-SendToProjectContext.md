# SendToProjectContext

Læs, hvad `/send-to-project`-kommandoen indsamlede om den aktuelle mappe og målprojektet, så sessionen kan handle på det. Skrivebeskyttet, og kun tilgængelig i den tur, hvor kommandoen kørte.

## Hvornår skal den bruges

- I den tur, som `/send-to-project` udløser, for at se den indsamlede mappe-/projektkontekst, som brugeren vil have overdraget til et andet projekt

## Aktivering

- Kommandobegrænset: registreret kun i den tur, hvor brugeren kørte `/send-to-project`; kald andre steder afvises.

## Parametre

- Ingen påkrævede parametre; den returnerer den kontekst, kommandoen allerede har indsamlet.

## Noter

- Indholdet returneres én gang — fang det, du har brug for, fra resultatet i stedet for at forvente at kunne genlæse det senere i sessionen.
- Den læser kontekst, den sender intet; selve overdragelsen udføres af kommandoforløbet.

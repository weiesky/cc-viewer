# DeferredToolPlaceholder

En reserveret pladsholder, der holder udskudt værktøjsindlæsning aktiv. Dens egen beskrivelse siger det rent ud: kald aldrig dette værktøj.

## Hvornår skal den bruges

- Aldrig. Den findes, så rammen kan holde den udskudte værktøjsmekanisme forbundet; den udfører ingen brugerrettet funktion.

## Aktivering

- Til stede, når udskudt værktøjsindlæsning er aktiv — standarden, da værktøjssøgning er slået til som standard.
- Intet dedikeret flag; den forsvinder, når værktøjssøgning er slået fra.

## Parametre

- Ingen værd at bruge — værktøjet er en pladsholder og må ikke kaldes.

## Noter

- Hvis du har brug for et udskudt værktøj, hent dets rigtige schema med `ToolSearch`, og kald det værktøj — gå aldrig gennem denne pladsholder.
- At se dette navn på en værktøjsliste er normalt og forventet; det er en implementeringsdetalje ved udskudt indlæsning, ikke en kapacitet.

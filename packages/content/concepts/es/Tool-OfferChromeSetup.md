# OfferChromeSetup

Pide al usuario que instale la extensión Claude in Chrome cuando una tarea necesita un navegador pero no hay ninguno conectado. Devuelve si el usuario conectó la extensión o rechazó.

## Cuándo usar

- Una tarea requiere control del navegador (la extensión Claude in Chrome) y no se detecta ninguna conexión de navegador

## Activación

- Condicional: se ofrece en sesiones interactivas cuando surge una tarea que requiere navegador y la extensión no se detecta — como máximo una vez por sesión.

## Parámetros

- Sin parámetros requeridos; el texto de la oferta y el flujo están integrados. Los campos opcionales se describen en el esquema anunciado en tu sesión.

## Notas

- El resultado es `connected` o `not_now` — respeta un rechazo y busca un camino sin navegador en lugar de volver a preguntar.
- Como se dispara como máximo una vez por sesión, ofrécela solo cuando un navegador sea genuinamente necesario.

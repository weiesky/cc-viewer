# set_goal

Establece una meta para la sesión: una condición de parada que un evaluador separado verifica. Claude pregunta primero al usuario, a menos que las propias palabras del usuario ya hayan pedido la meta.

## Cuándo usar

- El usuario pide a Claude trabajar hasta que se cumpla una condición verificable ("sigue hasta que pasen las pruebas")
- Una ejecución autónoma larga necesita un criterio de finalización objetivo

## Activación

- Requiere que `/goal` esté disponible: se necesita confianza en el workspace y hooks habilitados; no disponible cuando `disableAllHooks` es true o `allowManagedHooksOnly` está establecido.
- No utilizable dentro de contextos de agent (sub-agent).
- Renombrada desde `ProposeGoal` en versiones recientes (el tipo de entrada del SDK sigue siendo `ProposeGoalInput`); el nombre es snake_case en minúsculas.

## Parámetros

- El texto de la meta/condición y si se requiere aprobación del usuario — consulta el esquema anunciado en tu sesión. Sigue el comportamiento documentado para `ProposeGoal`, su predecesora.

## Notas

- La condición la comprueba un evaluador separado, así que formúlala objetivamente — "pasan todas las pruebas" funciona, "el código es bueno" no.
- Las metas que el usuario no pidió requieren su aprobación antes de surtir efecto.
- Predecesora: [ProposeGoal](Tool-ProposeGoal.md) — el mismo mecanismo de meta de sesión bajo su nombre anterior.

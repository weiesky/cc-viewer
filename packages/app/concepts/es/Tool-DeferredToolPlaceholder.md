# DeferredToolPlaceholder

Un marcador de posición reservado que mantiene activa la carga diferida de herramientas. Su propia descripción lo dice claramente: nunca llames a esta herramienta.

## Cuándo usar

- Nunca. Existe para que el harness pueda mantener cableado el mecanismo de herramientas diferidas; no cumple ninguna función de cara al usuario.

## Activación

- Presente siempre que la carga diferida de herramientas esté activa — lo predeterminado, ya que la búsqueda de herramientas está activada por defecto.
- Sin flag dedicado; desaparece cuando la búsqueda de herramientas está desactivada.

## Parámetros

- Ninguno que valga la pena usar — la herramienta es un marcador de posición y no debe invocarse.

## Notas

- Si necesitas una herramienta diferida, obtén su esquema real con `ToolSearch` y llama a esa herramienta — nunca pases por este marcador de posición.
- Ver este nombre en una lista de herramientas es normal y esperado; es un detalle de implementación de la carga diferida, no una capacidad.

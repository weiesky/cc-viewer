# WaitForMcpServers

Espera a los servidores MCP que aún se están conectando, para que sus herramientas estén disponibles antes de continuar. Existe para sesiones donde la búsqueda de herramientas está deshabilitada — con la búsqueda de herramientas activada, la carga diferida ya se encarga de los servidores que llegan tarde.

## Cuándo usar

- Una sesión con la búsqueda de herramientas deshabilitada necesita las herramientas de un servidor MCP, y el servidor aún se estaba conectando cuando comenzó la sesión
- Quieres bloquear hasta que se resuelva cada conexión MCP pendiente en lugar de fallar por una herramienta ausente

## Activación

- Solo está presente cuando la búsqueda de herramientas está deshabilitada — la búsqueda de herramientas está activada por defecto, así que esta herramienta aparece en sesiones donde `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` mantiene la búsqueda desactivada o `ENABLE_TOOL_SEARCH` está en off.
- Irrelevante cuando no hay servidores MCP configurados.

## Parámetros

- Sin parámetros requeridos. Los campos opcionales (como un timeout de espera) se describen en el esquema anunciado en tu sesión.

## Notas

- Con la búsqueda de herramientas activada (lo predeterminado), usa `ToolSearch` en su lugar — las herramientas diferidas afloran bajo demanda sin bloquear.
- Si un servidor no logra conectarse, esperar no lo arregla; revisa la configuración del servidor y la salida de estado de `/mcp`.

# RefreshMcpTools

Vuelve a consultar las listas de herramientas de los servidores MCP conectados y aplica cualquier cambio — herramientas que un servidor añadió, eliminó o renombró desde que comenzó la sesión.

## Cuándo usar

- Un servidor MCP fue (re)desplegado a mitad de sesión con un conjunto de herramientas cambiado y necesitas las nuevas definiciones
- Las herramientas de un servidor parecen obsoletas — las llamadas fallan con "herramienta desconocida" o errores de parámetros desactualizados

## Activación

- Desactivada por defecto; requiere `CLAUDE_CODE_ENABLE_REFRESH_MCP_TOOLS=1` y al menos un servidor MCP conectado.
- Requiere Claude Code ≥ 2.1.211.

## Parámetros

- Sin parámetros requeridos; la actualización se aplica a los servidores conectados. Los campos opcionales de acotación se describen en el esquema anunciado en tu sesión.

## Notas

- Actualizar relee las *definiciones* de las herramientas; no reconecta un servidor muerto ni reautentica credenciales caducadas.
- Tras una actualización, los esquemas obtenidos previamente pueden estar obsoletos — invoca las herramientas con sus definiciones actualizadas.

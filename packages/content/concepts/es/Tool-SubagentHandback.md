# SubagentHandback

Entrega el informe final de un sub-agent a la conversación que recibe su resultado. En modo automático, así es como un sub-agent local devuelve su conclusión a la conversación principal.

## Cuándo usar

- Dentro de un sub-agent que se ejecuta en modo automático, cuando su trabajo terminó y el resumen final debe llegar a la conversación receptora

## Activación

- Activada por defecto en modo automático para sub-agents locales lanzados mediante `Agent` (los forks excluidos).
- Desactívala con `CLAUDE_CODE_DISABLE_SUBAGENT_HANDBACK`.
- Requiere Claude Code ≥ 2.1.271.

## Parámetros

- Se describen en el esquema anunciado en tu sesión; espera un campo que lleve el texto del informe/resumen final.

## Notas

- El handback es el paso de *entrega*, no trabajo adicional: compón el informe que la conversación principal necesita (conclusiones, rutas de archivos, advertencias) y entrégalo una vez.
- Los sub-agents bifurcados no hacen handback — su contexto regresa directamente a la conversación principal.

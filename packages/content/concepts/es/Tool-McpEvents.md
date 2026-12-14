# McpEvents

Lista los tipos de eventos que ofrece un servidor MCP conectado y se suscribe a uno, para que el servidor empuje eventos a la sesión en lugar de que sondees sus herramientas.

## Cuándo usar

- Un servidor MCP anuncia eventos (cambios de archivos, mensajes, progreso) y quieres reaccionar a ellos a medida que ocurren
- De lo contrario sondearías una herramienta MCP en un bucle esperando un cambio de estado

## Activación

- Experimental y desactivada por defecto; condicionada por la variable de entorno `CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS` (presente en el binario 2.1.346; no documentada públicamente).
- Requiere un servidor MCP conectado que exponga realmente tipos de eventos.

## Parámetros

- Se describen en el esquema anunciado en tu sesión; espera una forma de listar los tipos de eventos de un servidor y de suscribirte/cancelar la suscripción a uno elegido.

## Notas

- Las suscripciones entregan eventos como notificaciones de sesión; cancela la suscripción cuando haya pasado la condición que te interesaba.
- No todos los servidores MCP ofrecen eventos — lista primero, suscríbete después, y recurre al sondeo cuando la lista esté vacía.

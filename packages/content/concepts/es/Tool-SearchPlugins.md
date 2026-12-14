# SearchPlugins

Busca en el catálogo de plugins de claude.ai por palabra clave para encontrar plugins que el usuario podría instalar.

## Cuándo usar

- El usuario pregunta qué plugins existen para una herramienta o flujo de trabajo ("¿hay un plugin para Slack?")
- Quieres recomendar un plugin antes de renderizar una tarjeta de instalación mediante `SuggestPluginInstall`

## Activación

- Solo en sesiones cloud o en la app Desktop (las mismas sesiones que exponen `ListPlugins`).
- No disponible en proveedores de terceros ni en una sesión de terminal simple.

## Parámetros

- `query` / `keywords` (opcional): Términos de búsqueda para filtrar el catálogo. Los nombres exactos de los campos se describen en el esquema anunciado en tu sesión.

## Ejemplos

### Ejemplo 1: Buscar plugins relacionados con Slack

```
SearchPlugins(query="slack")
```

## Notas

- Esto busca el *catálogo*; usa `ListPlugins` para los plugins ya habilitados.
- Combínalo con `SuggestPluginInstall` para renderizar una tarjeta de instalación para un plugin que hayas encontrado.

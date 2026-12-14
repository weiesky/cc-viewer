# SearchSkills

Busca en el catálogo de skills de claude.ai skills que el usuario podría habilitar, por palabra clave.

## Cuándo usar

- El usuario pregunta qué skills existen para una tarea ("¿hay un skill para X?")
- Quieres recomendar un skill antes de sugerirlo mediante `SuggestSkills`

## Activación

- Solo en sesiones cloud o en la app Desktop (las mismas sesiones que exponen `ListPlugins` / `ListSkills`).
- No disponible en proveedores de terceros ni en una sesión de terminal simple.

## Parámetros

- `query` / `keywords` (opcional): Términos de búsqueda para filtrar el catálogo. Los nombres exactos de los campos se describen en el esquema anunciado en tu sesión.

## Ejemplos

### Ejemplo 1: Buscar skills relacionadas con revisión

```
SearchSkills(query="code review")
```

## Notas

- Esto busca el *catálogo* de skills añadibles; usa `ListSkills` para las skills ya habilitadas en la sesión.
- Combínalo con `SuggestSkills` para renderizar una tarjeta de añadir para un skill que hayas encontrado.

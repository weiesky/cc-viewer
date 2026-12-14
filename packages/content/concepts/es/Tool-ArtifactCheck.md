# ArtifactCheck

Comprueba las precondiciones para publicar un artifact (o un proyecto de design-sync) e informa por qué no puede proceder la publicación cuando no se cumplen.

## Cuándo usar

- Antes de publicar, para confirmar que la sesión es elegible (plan, inicio de sesión, capacidad) en lugar de fallar a mitad de la publicación
- Diagnosticar una publicación rechazada: la herramienta informa qué precondición falló

## Activación

- Parte del conjunto de herramientas de artifacts; mismo condicionamiento que `Artifact`. Los flags relacionados `CLAUDE_CODE_ARTIFACT_TOOLSET` / `CLAUDE_CODE_ARTIFACT_VERIFY` existen en el binario 2.1.346; su asignación exacta a esta herramienta no está documentada públicamente.

## Parámetros

- Se describen en el esquema anunciado en tu sesión; espera que se compruebe la URL del artifact o la intención de publicación.

## Notas

- El comportamiento exacto se infiere de evidencia del binario (cadenas de reglas de permisos y de contabilidad de tokens) — verifícalo contra tu versión antes de confiar en los detalles.
- Una comprobación superada no publica nada; continúa con la propia herramienta `Artifact`.

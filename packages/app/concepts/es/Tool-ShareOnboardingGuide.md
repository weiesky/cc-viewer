# ShareOnboardingGuide

Sube el `ONBOARDING.md` del workspace y devuelve un enlace para compartir que los compañeros de equipo pueden abrir en Claude Code para iniciar su propio onboarding.

## Cuándo usar

- Durante `/team-onboarding`, después de escribir o actualizar la guía de onboarding y cuando el usuario quiere distribuirla

## Activación

- Condicionada por plan: requiere una suscripción de claude.ai en un plan Team o Enterprise.
- Se invoca desde el flujo `/team-onboarding`; no está disponible en general en otras sesiones.

## Parámetros

- Se describen en el esquema anunciado en tu sesión; típicamente la ruta al documento de onboarding (predeterminado `ONBOARDING.md`).

## Notas

- El enlace devuelto está pensado para compartirse — trata la guía subida como contenido visible para el equipo, no como notas privadas.
- Si el workspace aún no tiene `ONBOARDING.md`, escribe uno primero; la herramienta comparte lo que exista.

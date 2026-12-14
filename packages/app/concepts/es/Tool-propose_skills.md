# propose_skills

Muestra al usuario una tarjeta de revisión de skills que Claude propone guardar en su cuenta de claude.ai — típicamente skills que la sesión acaba de crear o refinar. El usuario elige cuáles conservar.

## Cuándo usar

- Se crearon una o más skills en la sesión y están listas para guardarse en la cuenta del usuario
- El usuario pidió persistir un flujo de trabajo como skill reutilizable

## Activación

- Solo en ciertas sesiones cloud (p. ej. sesiones de Cowork en la nube); desactivada en sesiones de terminal simples y en proveedores de terceros.

## Parámetros

- Se describen en el esquema anunciado en tu sesión; espera una lista de skills propuestas (nombres y cuerpos) para renderizar en la tarjeta de revisión.

## Notas

- El nombre de la herramienta es snake_case en minúsculas — `propose_skills`, no `ProposeSkills`. Coincide con las mayúsculas exactas al referenciarla.
- La tarjeta es una propuesta: no se guarda nada hasta que el usuario acepta entradas en ella.

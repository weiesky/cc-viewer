# ShowOnboardingRolePicker

Renderiza una fila clicable de chips selectores de rol durante el onboarding de Cowork, permitiendo al usuario elegir el rol que moldea su flujo de onboarding.

## Cuándo usar

- Solo dentro del flujo de onboarding de Cowork, cuando el usuario debe elegir un rol para continuar

## Activación

- Condicionada por sesión al onboarding de Cowork; el conjunto de roles mostrados lo define el cliente.
- Desactivada en sesiones de terminal regulares y en cualquier otro lugar.

## Parámetros

- Se describen en el esquema anunciado en tu sesión; la lista de roles en sí proviene del cliente, no del modelo.

## Notas

- Esta es una herramienta de renderizado de UI: su resultado es la selección de chip del usuario, no datos que tú obtienes.
- Fuera del flujo de onboarding no está registrada en absoluto — no la esperes en una sesión normal.

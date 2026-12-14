# SendToProjectContext

Lee lo que el comando `/send-to-project` recopiló sobre la carpeta actual y el proyecto destino, para que la sesión pueda actuar en consecuencia. Solo lectura, y disponible únicamente en el turno donde se ejecutó el comando.

## Cuándo usar

- En el turno desencadenado por `/send-to-project`, para ver el contexto de carpeta/proyecto recopilado que el usuario quiere entregar a otro proyecto

## Activación

- Condicionada por comando: registrada solo para el turno en el que el usuario ejecutó `/send-to-project`; llamarla en otro lugar se rechaza.

## Parámetros

- Sin parámetros requeridos; devuelve el contexto que el comando ya recopiló.

## Notas

- El contenido se devuelve una vez — captura lo que necesites del resultado en lugar de esperar a releerlo más tarde en la sesión.
- Lee contexto, no envía nada; la entrega real la realiza el propio flujo del comando.

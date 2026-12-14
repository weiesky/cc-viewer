# SendToProjectContext

Leia o que o comando `/send-to-project` coletou sobre a pasta atual e o projeto de destino, para que a sessão possa agir sobre isso. Somente leitura, e disponível apenas na rodada em que o comando rodou.

## Quando usar

- Na rodada disparada por `/send-to-project`, para ver o contexto de pasta/projeto coletado que o usuário quer entregar a outro projeto

## Ativação

- Restrito ao comando: registrado apenas para a rodada em que o usuário executou `/send-to-project`; chamá-lo em outro lugar é recusado.

## Parâmetros

- Nenhum parâmetro obrigatório; retorna o contexto que o comando já coletou.

## Observações

- O conteúdo é retornado uma vez — capture o que precisar do resultado em vez de esperar relê-lo mais tarde na sessão.
- Ele lê contexto, não envia nada; a entrega real é realizada pelo próprio fluxo do comando.

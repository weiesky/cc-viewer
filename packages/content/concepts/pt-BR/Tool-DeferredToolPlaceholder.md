# DeferredToolPlaceholder

Um placeholder reservado que mantém o carregamento deferred de ferramentas ativo. A própria descrição dele diz claramente: nunca chame esta ferramenta.

## Quando usar

- Nunca. Ele existe para que o harness possa manter o mecanismo de ferramentas deferred conectado; não desempenha nenhuma função voltada ao usuário.

## Ativação

- Presente sempre que o carregamento deferred de ferramentas está ativo — o padrão, já que a busca de ferramentas é ativada por padrão.
- Sem flag dedicada; ele desaparece quando a busca de ferramentas está desativada.

## Parâmetros

- Nenhum que valha a pena usar — a ferramenta é um placeholder e não deve ser invocada.

## Observações

- Se você precisar de uma ferramenta deferred, busque o schema real dela com `ToolSearch` e chame essa ferramenta — nunca passe por este placeholder.
- Ver este nome em uma lista de ferramentas é normal e esperado; é um detalhe de implementação do carregamento deferred, não uma capacidade.

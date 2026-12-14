# OfferChromeSetup

Peça ao usuário para instalar a extensão Claude in Chrome quando uma tarefa precisa de um navegador mas nenhum está conectado. Retorna se o usuário conectou a extensão ou recusou.

## Quando usar

- Uma tarefa requer controle de navegador (a extensão Claude in Chrome) e nenhuma conexão de navegador é detectada

## Ativação

- Condicional: oferecida em sessões interativas quando surge uma tarefa que exige navegador e a extensão não é detectada — no máximo uma vez por sessão.

## Parâmetros

- Nenhum parâmetro obrigatório; o texto da oferta e o fluxo são embutidos. Campos opcionais são descritos pelo schema anunciado na sua sessão.

## Observações

- O resultado é `connected` ou `not_now` — respeite uma recusa e encontre um caminho sem navegador em vez de perguntar de novo.
- Como dispara no máximo uma vez por sessão, só ofereça quando um navegador for genuinamente necessário.

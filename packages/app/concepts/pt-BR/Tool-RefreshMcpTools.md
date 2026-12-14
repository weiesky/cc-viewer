# RefreshMcpTools

Consulte novamente as listas de ferramentas dos servidores MCP conectados e aplique quaisquer mudanças — ferramentas que um servidor adicionou, removeu ou renomeou desde o início da sessão.

## Quando usar

- Um servidor MCP foi (re)implantado no meio da sessão com um conjunto de ferramentas alterado e você precisa das novas definições
- As ferramentas de um servidor parecem desatualizadas — chamadas falham com "unknown tool" ou erros de parâmetros desatualizados

## Ativação

- Desativado por padrão; requer `CLAUDE_CODE_ENABLE_REFRESH_MCP_TOOLS=1` e pelo menos um servidor MCP conectado.
- Requer Claude Code ≥ 2.1.211.

## Parâmetros

- Nenhum parâmetro obrigatório; a atualização se aplica aos servidores conectados. Campos opcionais de escopo são descritos pelo schema anunciado na sua sessão.

## Observações

- A atualização relê as *definições* das ferramentas; ela não reconecta um servidor morto nem reautentica credenciais expiradas.
- Após uma atualização, schemas buscados anteriormente podem estar desatualizados — chame as ferramentas pelas definições atualizadas.

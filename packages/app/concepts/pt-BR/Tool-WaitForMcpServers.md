# WaitForMcpServers

Aguarde servidores MCP que ainda estão conectando, para que as ferramentas deles fiquem disponíveis antes de prosseguir. Ele existe para sessões onde a busca de ferramentas está desativada — com a busca de ferramentas ativada, o carregamento deferred já cuida dos servidores que chegam atrasados.

## Quando usar

- Uma sessão com a busca de ferramentas desativada precisa das ferramentas de um servidor MCP, e o servidor ainda estava conectando quando a sessão iniciou
- Você quer bloquear até que toda conexão MCP pendente se resolva, em vez de falhar por uma ferramenta ausente

## Ativação

- Presente apenas quando a busca de ferramentas está desativada — a busca de ferramentas é ativada por padrão, então esta ferramenta aparece em sessões onde `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` mantém a busca desligada ou `ENABLE_TOOL_SEARCH` está definida como off.
- Irrelevante quando nenhum servidor MCP está configurado.

## Parâmetros

- Nenhum parâmetro obrigatório. Campos opcionais (como um timeout de espera) são descritos pelo schema anunciado na sua sessão.

## Observações

- Com a busca de ferramentas ativada (o padrão), use `ToolSearch` — ferramentas deferred surgem sob demanda sem bloquear.
- Se um servidor falhar ao conectar, esperar não resolve; verifique a configuração do servidor e a saída de status de `/mcp`.

# McpEvents

Liste os tipos de evento que um servidor MCP conectado oferece e assine um deles, para que o servidor envie eventos à sessão em vez de você fazer polling das ferramentas dele.

## Quando usar

- Um servidor MCP anuncia eventos (mudanças de arquivo, mensagens, progresso) e você quer reagir a eles conforme acontecem
- Você faria polling de uma ferramenta MCP em loop esperando uma mudança de estado

## Ativação

- Experimental e desativado por padrão; controlado pela variável de ambiente `CLAUDE_CODE_EXPERIMENTAL_MCP_EVENTS` (presente no binário 2.1.346; não documentado publicamente).
- Requer um servidor MCP conectado que realmente exponha tipos de evento.

## Parâmetros

- Descritos pelo schema anunciado na sua sessão; espere uma forma de listar os tipos de evento de um servidor e de assinar/cancelar a assinatura de um escolhido.

## Observações

- Assinaturas entregam eventos como notificações de sessão; cancele a assinatura quando a condição que importava tiver passado.
- Nem todo servidor MCP oferece eventos — liste primeiro, assine depois, e recorra a polling quando a lista estiver vazia.

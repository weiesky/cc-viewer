# SubagentHandback

Entregue o relatório final de um subagent à conversa que recebe o resultado dele. No modo automático, é assim que um subagent local devolve a conclusão à conversa pai.

## Quando usar

- Dentro de um subagent rodando em modo automático, quando o trabalho termina e o resumo final precisa chegar à conversa receptora

## Ativação

- Ativado por padrão no modo automático para subagents locais lançados via `Agent` (forks excluídos).
- Desative com `CLAUDE_CODE_DISABLE_SUBAGENT_HANDBACK`.
- Requer Claude Code ≥ 2.1.271.

## Parâmetros

- Descritos pelo schema anunciado na sua sessão; espere um campo carregando o texto do relatório/resumo final.

## Observações

- O handback é a etapa de *entrega*, não trabalho extra: componha o relatório de que o pai precisa (conclusões, caminhos de arquivo, ressalvas) e entregue-o uma vez.
- Subagents forkados não fazem handback — o contexto deles retorna diretamente ao pai.

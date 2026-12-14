# ArtifactCheck

Verifique as pré-condições para publicar um artifact (ou um projeto design-sync) e relate por que a publicação não pode prosseguir quando elas não são atendidas.

## Quando usar

- Antes de publicar, para confirmar que a sessão é elegível (plano, login, capacidade) em vez de falhar no meio da publicação
- Diagnosticar uma publicação recusada: a ferramenta relata qual pré-condição falhou

## Ativação

- Parte do conjunto de ferramentas de artifact; mesmo condicionamento do `Artifact`. Flags relacionadas `CLAUDE_CODE_ARTIFACT_TOOLSET` / `CLAUDE_CODE_ARTIFACT_VERIFY` existem no binário 2.1.346; o mapeamento exato delas para esta ferramenta não é documentado publicamente.

## Parâmetros

- Descritos pelo schema anunciado na sua sessão; espere receber a URL do artifact ou a intenção de publicação a ser verificada.

## Observações

- O comportamento exato é inferido de evidências do binário (strings de regras de permissão e contabilidade de tokens) — verifique contra a sua versão antes de confiar em detalhes.
- Uma verificação aprovada não publica nada; prossiga com a própria ferramenta `Artifact`.

# set_goal

Defina uma meta para a sessão: uma condição de parada que um avaliador separado verifica. O Claude pergunta ao usuário primeiro, a menos que as próprias palavras do usuário já tenham pedido a meta.

## Quando usar

- O usuário pede que o Claude trabalhe até que uma condição verificável se mantenha ("continue até os testes passarem")
- Uma execução autônoma longa precisa de um critério objetivo de conclusão

## Ativação

- Requer que o `/goal` esteja disponível: confiança no workspace e hooks habilitados são necessários; indisponível quando `disableAllHooks` é true ou `allowManagedHooksOnly` está definido.
- Não utilizável dentro de contextos de agent (subagent).
- Renomeado de `ProposeGoal` em versões recentes (o tipo de entrada do SDK ainda é `ProposeGoalInput`); o nome é lowercase snake_case.

## Parâmetros

- O texto da meta/condição e se a aprovação do usuário é necessária — veja o schema anunciado na sua sessão. Combine o comportamento documentado para `ProposeGoal`, seu predecessor.

## Observações

- A condição é verificada por um avaliador separado, então formule-a objetivamente — "todos os testes passam" funciona, "o código está bom" não.
- Metas que o usuário não pediu exigem a aprovação dele antes de entrar em vigor.
- Predecessor: [ProposeGoal](Tool-ProposeGoal.md) — o mesmo mecanismo de meta de sessão sob seu nome anterior.

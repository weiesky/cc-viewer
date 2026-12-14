# SearchSkills

Busque no catálogo de skills do claude.ai por skills que o usuário poderia habilitar, por palavra-chave.

## Quando usar

- O usuário pergunta quais skills existem para uma tarefa ("existe uma skill para X?")
- Você quer recomendar uma skill antes de sugeri-la via `SuggestSkills`

## Ativação

- Apenas em sessões na nuvem ou no app Desktop (as mesmas sessões que expõem `ListPlugins` / `ListSkills`).
- Não disponível em provedores de terceiros nem em uma sessão de terminal comum.

## Parâmetros

- `query` / `keywords` (opcional): Termos de busca para filtrar o catálogo. Os nomes exatos dos campos são descritos pelo schema anunciado na sua sessão.

## Exemplos

### Exemplo 1: Buscar skills relacionadas a revisão

```
SearchSkills(query="code review")
```

## Observações

- Isto busca no *catálogo* de skills adicionáveis; use `ListSkills` para as skills já habilitadas na sessão.
- Combine com `SuggestSkills` para renderizar um card de adição de uma skill que você encontrou.

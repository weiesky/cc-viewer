# SearchPlugins

Busque no catálogo de plugins do claude.ai por palavra-chave para encontrar plugins que o usuário poderia instalar.

## Quando usar

- O usuário pergunta quais plugins existem para uma ferramenta ou fluxo de trabalho ("existe um plugin para Slack?")
- Você quer recomendar um plugin antes de renderizar um card de instalação via `SuggestPluginInstall`

## Ativação

- Apenas em sessões na nuvem ou no app Desktop (as mesmas sessões que expõem `ListPlugins`).
- Não disponível em provedores de terceiros nem em uma sessão de terminal comum.

## Parâmetros

- `query` / `keywords` (opcional): Termos de busca para filtrar o catálogo. Os nomes exatos dos campos são descritos pelo schema anunciado na sua sessão.

## Exemplos

### Exemplo 1: Buscar plugins relacionados ao Slack

```
SearchPlugins(query="slack")
```

## Observações

- Isto busca no *catálogo*; use `ListPlugins` para plugins já habilitados.
- Combine com `SuggestPluginInstall` para renderizar um card de instalação de um plugin que você encontrou.

# ShowOnboardingRolePicker

Renderize uma linha clicável de chips de seleção de papel durante o onboarding do Cowork, permitindo que o usuário escolha o papel que molda o fluxo de onboarding dele.

## Quando usar

- Somente dentro do fluxo de onboarding do Cowork, quando o usuário precisa escolher um papel para continuar

## Ativação

- Restrito à sessão de onboarding do Cowork; o conjunto de papéis exibido é definido pelo cliente.
- Desativado em sessões de terminal comuns e em todos os outros lugares.

## Parâmetros

- Descritos pelo schema anunciado na sua sessão; a própria lista de papéis vem do cliente, não do modelo.

## Observações

- Esta é uma ferramenta de renderização de UI: o resultado dela é a seleção de chip do usuário, não um dado que você busca.
- Fora do fluxo de onboarding ela não é registrada — não espere encontrá-la em uma sessão normal.

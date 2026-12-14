# ShareOnboardingGuide

Faça upload do `ONBOARDING.md` do workspace e retorne um link de compartilhamento que colegas possam abrir no Claude Code para iniciar o próprio onboarding.

## Quando usar

- Durante o `/team-onboarding`, depois que o guia de onboarding foi escrito ou atualizado e o usuário quer distribuí-lo

## Ativação

- Restrito a plano: requer uma assinatura claude.ai em um plano Team ou Enterprise.
- Chamado a partir do fluxo `/team-onboarding`; não disponível de forma geral em outras sessões.

## Parâmetros

- Descritos pelo schema anunciado na sua sessão; tipicamente o caminho para o documento de onboarding (padrão `ONBOARDING.md`).

## Observações

- O link retornado destina-se a ser compartilhado — trate o guia enviado como conteúdo visível para a equipe, não como notas privadas.
- Se o workspace ainda não tem um `ONBOARDING.md`, escreva um primeiro; a ferramenta compartilha o que existe.

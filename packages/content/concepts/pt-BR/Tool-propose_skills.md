# propose_skills

Mostre ao usuário um card de revisão com skills que o Claude propõe salvar na conta claude.ai dele — tipicamente skills que a sessão acabou de criar ou refinar. O usuário escolhe quais manter.

## Quando usar

- Uma ou mais skills foram criadas na sessão e estão prontas para serem salvas na conta do usuário
- O usuário pediu para persistir um fluxo de trabalho como uma skill reutilizável

## Ativação

- Apenas em certas sessões na nuvem (por exemplo, sessões cloud do Cowork); desativado em sessões de terminal comuns e em provedores de terceiros.

## Parâmetros

- Descritos pelo schema anunciado na sua sessão; espere uma lista de skills propostas (nomes e corpos) para renderizar no card de revisão.

## Observações

- O nome da ferramenta é lowercase snake_case — `propose_skills`, não `ProposeSkills`. Use o casing exato ao referenciá-la.
- O card é uma proposta: nada é salvo até o usuário aceitar as entradas nele.

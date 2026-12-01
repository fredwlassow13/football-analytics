# Fontes para Brasileirão e Libertadores

O objetivo é reproduzir os mapas, redes, evolução de xG e rankings da Mesa
Tática com eventos por partida. A evidência abaixo é pública. Para aprovar
um fornecedor ainda faltam amostras da edição e do pacote que seriam usados.

| Candidato | Evidência pública | Confirmação necessária |
| --- | --- | --- |
| **Hudl StatsBomb** | O feed de eventos usa o formato que o projeto já integra e a oferta comercial inclui eventos e dados 360. | Cobertura de Série A do Brasil e Libertadores por edição, com confirmação de destino Z e 360 por jogo. [Produto](https://www.hudl.com/products/statsbomb/faq) |
| **Hudl Wyscout** | A API exemplifica passe com destino XY e destinatário, chute com xG, zona de gol e vínculo com goleiro. | Payloads das duas competições, regra de classificação de dribles e disponibilidade de destino contínuo. Uma zona categórica pede visualização por zonas. [Especificação](https://apidocs.wyscout.com/) |
| **Stats Perform Opta** | Documenta origem e destino XY dos passes. A definição padrão separa cruzamentos, arremessos de goleiro e laterais. | Confirmar edição, pacote, destinatário, xG por chute e vínculo com ação de goleiro. [Definições](https://www.statsperform.com/opta-event-definitions/) · [Feeds](https://www.statsperform.com/products/opta-data-feeds/) |
| **Sportradar Soccer Extended** | Documenta eventos com XY, estatísticas de passes e dribles e níveis de cobertura. | Confirmar Extended nas duas edições. Testar se o evento fornece origem e destino com destinatário, além de xG e vínculo com goleiro. [Guia](https://developer.sportradar.com/soccer/docs/soccer-ig-api-basics) |
| **Sportmonks** | A demonstração de Coritiba × Bahia, fixture 19621912, traz escalações, placar, estatísticas e cronologia de gols, cartões e trocas. Anuncia Libertadores e uma camada de xG para o Brasileirão. | Confirmar todos os passes e dribles individuais e o destino das ações. Coordenadas da bola de uma série separada não permitem reconstruir uma rede com destinatários verificados. [Brasileirão](https://www.sportmonks.com/football-api/brasileirao-api/) · [Libertadores](https://www.sportmonks.com/football-api/copa-libertadores-api/) · [Respostas demonstrativas](https://docs.sportmonks.com/v3/api/demo-response-files) |

## Inspeção do JSON demonstrativo

Baixei a amostra pública de Nottingham Forest × Manchester United,
fixture 19427552. O array de eventos tem **11 registros** de gol, cartão
amarelo e substituição, com jogador e relógio. Nenhum desses registros
tem coordenadas, e o array não inclui passes ou dribles individuais.
O exemplo confirma a granularidade dessa consulta de cronologia da Premier
League. A cobertura de outros recursos e pacotes continua em aberto.
[Arquivo anunciado na documentação](https://docs.sportmonks.com/v3/api/demo-response-files)

## Protocolo para a amostra

- **Brasileirão Série A.** Três jogos da edição-alvo, incluindo jogo comum,
  expulsão e substituição de goleiro ou muitas trocas.
- **Libertadores.** Três jogos da edição-alvo, incluindo fase de grupos,
  mata-mata e disputa de pênaltis. Comparar a cobertura com a lista da edição.
- Pedir eventos, escalações, convenção espacial, relógio e desfechos por ID.
  Incluir exemplo de retificação de evento e política de atualização.

| Recurso | Cobertura a medir |
| --- | --- |
| Finalizações e xG | Chutes com origem, desfecho e xG vinculado ao ID do evento. |
| Vista do gol | Chutes com destino Y e Z medidos. Separar o caso de zona categórica. |
| Passes e rede | Passes com origem, destino e desfecho. Medir destinatário entre passes completos e conferir o limite de jogadores pelo relógio das trocas. |
| Dribles e ranking | Dribles com jogador, desfecho e relógio. Documentar a definição dos eventos antes de comparar fornecedores. |
| Goleiros | Função no elenco, vínculo com o chute e registro de reservas. |
| Metadados | Conciliação de placar, fase, disputa, acréscimos e IDs com registro oficial. |

Confirmar por escrito os direitos de armazenar histórico, exibir eventos e
gráficos, entregar PNG/SVG e servir dados pela API do produto. Conferir
escudos separadamente. Os termos da base aberta atual restringem exploração
comercial de dados e análises derivadas. [StatsBomb Open Data](https://github.com/hudl/open-data/blob/master/LICENSE.pdf)

Priorizar amostras de StatsBomb, Wyscout e Opta para mapas. Avaliar Sportradar
Extended conforme a matriz por edição. Considerar Sportmonks para calendário,
placar e elenco enquanto a granularidade dos mapas aguarda prova. A avaliação
pública não confirmou uma amostra autenticada das duas competições.

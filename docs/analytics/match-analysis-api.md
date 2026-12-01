# API de análise de partidas

Os recursos ficam em `/api/v1/matches/{match_id}/analysis`. O caminho recebe o
UUID interno de `GET /api/v1/matches`. Os filtros `team_id` e `player_id` recebem
IDs da StatsBomb, que também aparecem em `summary.entities`. Selecionar um jogador
preenche a equipe correspondente. O parâmetro repetível `period` seleciona
períodos de jogo, por exemplo `?period=1&period=2`. A seleção padrão inclui todos
os períodos disponíveis, incluindo a prorrogação quando houver. A disputa de
pênaltis fica fora dos recursos analíticos.

As rotas de partidas retornam `home_statsbomb_team_id` e
`away_statsbomb_team_id` quando cada equipe tem um mapeamento StatsBomb único.
A Mesa Tática usa esses IDs para associar o elenco ao lado do campo.

| Recurso GET | Dados e opções |
| --- | --- |
| `/context` | Elenco, goleiros identificados, períodos e proveniência para preparar a interface sem calcular métricas. |
| `/summary` | Métricas habilitadas no executor, com unidades, valores, população, cobertura e motivos. `group=team` é o padrão, e `group=player` lista os jogadores do recorte. `player_id` seleciona automaticamente o grupo de jogadores. `view=overview\|passes\|dribbles\|goalkeepers` limita os cálculos ao grupo usado pela tela. Sem `view`, retorna o catálogo completo. `entities` inclui o elenco completo. |
| `/events` | Eventos em ordem de origem, coordenadas StatsBomb, tempo em milissegundos, atributos de passe e de finalização, incluindo xG. Aceita `event_type` (nome exato, como `Shot`), `event_id` (UUID StatsBomb), `limit` (1–500, padrão 100) e `offset`. `total` conta os registros do recorte antes da paginação. |
| `/xg-evolution` | Série de xG acumulado a partir de zero para cada equipe do recorte ou para o jogador selecionado. Cada ponto inclui ID do chute, período, tempo acumulado e quantidade de chutes sem xG até o ponto. O eixo pode usar os limites de período retornados pela API. |
| `/goalkeeper-map` | Pares chute–goleiro classificados no recorte, com IDs, categoria, proveniência e coordenadas da origem do chute. A equipe e o jogador filtram o goleiro. Chutes sem vínculo e a disputa de pênaltis ficam fora do mapa. |
| `/defensive-map` | Mapa, grade e contagens de ações defensivas por tipo. Exige equipe ou jogador e aceita `group=all\|recoveries\|duels\|pressure\|blocks_clearances\|fouls\|aerials`. O resultado inclui os IDs das ações e problemas de localização. |
| `/pass-network-windows` | Redes por trecho tático, com escalação nominal de até 11 jogadores, origens médias e conexões de passes completos. Exige equipe ou jogador para determinar a equipe. O filtro de períodos limita os trechos retornados. A interface usa o jogador selecionado como destaque. |
| `/pass-network` | Requer `team_id` ou `player_id`. Retorna origens médias e conexões direcionadas de passes completos com IDs dos eventos. Com jogador, mantém as conexões em que ele participou como origem ou destino e os nós associados, calculados no recorte da equipe. Os motivos de revisão descrevem a cobertura da equipe no período. |
| `/heatmap` | Requer `player_id`. Aceita `kind=activity` (padrão) ou `kind=pass`, `columns` (1–120, padrão 12) e `rows` (1–80, padrão 8). Retorna contagens e IDs por célula na grade StatsBomb 120 × 80, indexada a partir de zero. |

A resposta contém o recorte efetivo em `scope`, a versão da API analítica,
a versão do catálogo e a proveniência em `source`. As coordenadas usam a
orientação original do provedor. Em `events`, `timestamp_ms` é relativo ao
período. `elapsed_ms` soma as durações dos períodos anteriores, sem incluir
intervalos. O tempo de origem é preservado inclusive em registros que excedem
o relógio do período. Para consultar os eventos de uma célula ou conexão,
use os IDs em `/events?event_id=...`. Aplique filtros adicionais somente
quando fizerem parte do recorte desejado. Em uma conexão, por exemplo, o
jogador selecionado pode ser o destinatário do passe.

## Cobertura e erros

- Os valores de resumo mantêm os estados do executor, com `null` para valores
  desconhecidos ou não aplicáveis. Decimais são serializados como strings.
- A lista de eventos registra o que a fonte observou. Com jogador, a resposta
  inclui `player_presence`, que distingue presença confirmada, ausência no
  recorte com evidência e participação desconhecida.
- A rede e o heatmap retornam `data: null` com estado `unknown` ou
  `not_applicable` quando a participação no recorte não sustenta uma contagem.
  Presença confirmada e grade sem ações válidas resultam em células com zero.
- O heatmap de passes identifica eventos fora do campo e devolve a grade
  parcial com estado `review`. No de atividade, os problemas de localização
  são detalhados em `location_issues` e a grade fica nula, conforme a regra
  de agregação existente. Eventos com tipo ainda não classificado na política
  de atividade são sinalizados em `unclassified_event_ids`, com estado `review`
  e grade nula. Nos dados auditados da Copa, isso inclui registros `Error` e
  `Own Goal Against`.
- UUID de partida inexistente retorna 404. Filtros incompatíveis com o elenco
  ou períodos disponíveis retornam 422. Fontes ausentes, inválidas ou sem um
  cálculo de participação compatível retornam 409. Falhas SQLAlchemy retornam 503.

## Armazenamento e reutilização

As fontes auditadas e os cálculos de participação permanecem no PostgreSQL.
As rotas analíticas usam uma transação somente leitura com snapshot consistente.
A cada consulta, a API lê os metadados para localizar a versão de participação
compatível com os hashes correntes. Os payloads e intervalos vinculados são
verificados ao preparar o contexto de uma versão da partida.

Os resultados derivados ficam em caches LRU limitados, em memória por processo
da API. A chave inclui a partida, IDs e hashes das fontes, ID do cálculo de
participação e versões do catálogo e da API analítica. O resumo é reutilizado
por grupo, períodos e visão solicitada, com filtros de equipe e jogador aplicados às linhas
prontas. O índice de eventos é reutilizado para filtros e paginação. Redes são
reutilizadas por equipe e períodos. As grades também consideram jogador, tipo
e resolução. Consultas repetidas podem usar o cache mesmo quando o filtro de
visualização muda.

Um novo hash exige o cálculo de participação correspondente e identifica outra
entrada. Um payload mais recente com o mesmo hash permite reutilizar a entrada
vinculada ao cálculo. A invalidação pressupõe que fontes e cálculos sejam
imutáveis, conforme o pipeline de ingestão. O cache é temporário, independente
em cada worker e reconstruído após reinício ou expulsão por capacidade.
Os JSONs auditados em `outputs/` continuam como exportações locais. A API
funciona com os dados do banco, e os GETs não iniciam ingestões nem gravam
resultados no PostgreSQL.


## Catálogo de partidas

`GET /api/v1/matches/seasons` lista as temporadas com partidas cadastradas,
agrupáveis por competição. As respostas de lista e detalhe de partidas
incluem competição, temporada, fase, placar da disputa e referências de
bandeira quando disponíveis. A fase vem do índice de partidas e os pênaltis são calculados com os chutes
do período 5 no fluxo de importação auditada. Os placares são persistidos
separadamente. Bandeiras são obtidas do catálogo local quando disponíveis.
As posições dos goleiros de 2022 usam também a lista oficial da FIFA. Na ausência
desses metadados, os campos opcionais são nulos.

A exportação 1.1.0 inclui `analysis.tactical_windows.data.networks`, com a mesma
escalação, nós e conexões da rota `/pass-network-windows`. Arquivos 1.0.0 continuam
legíveis. Para gerar o lote novo, use um diretório separado.


## Equipes por edição

O endpoint GET /api/v1/seasons/{season_id}/dribbles devolve a cobertura da
edição e as contagens por equipe e jogo com UUID, adversário, data e duração
registrada. A consulta usa os eventos vinculados à escalação auditada e o mesmo
normalizador da análise de partida. Jogos sem fonte validada têm contagens e
duração nulas. Zero indica ausência de dribles na fonte verificada.

A média por jogo usa as partidas cobertas. A taxa por 90 usa a soma das
contagens dividida pela soma dos minutos registrados, multiplicada por 90.
O tempo inclui acréscimos e prorrogação. A disputa fica fora do cálculo.

O endpoint GET /api/v1/seasons/{season_id}/attack usa a mesma estrutura para
finalizações, chutes no alvo, xG completo e contagem de chutes com xG. Uma
partida com finalizações sem xG mantém xG total nulo, inclusive no ranking.
Com fonte validada e zero finalizações, o xG é zero. Cada métrica usa os seus
próprios jogos cobertos para as médias e taxas.

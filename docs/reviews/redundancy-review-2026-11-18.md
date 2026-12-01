# Varredura de código e testes — 18/11/2026

## Resultado

Há cópias locais descartáveis e repetição de implementação, mas não foi confirmada
nenhuma função de produção sem uso nem teste ativo sem finalidade. Repetição textual
não basta para justificar exclusão: vários testes iguais exercitam implementações
diferentes por meio de imports e auxiliares locais.

Nenhum código, teste, configuração ou artefato existente foi removido ou alterado.
Este relatório é o único arquivo acrescentado pela revisão.

## Escopo e método

- 374 arquivos Python mantidos: 175 em `src`, 167 em `tests`, 19 em `scripts` e
  13 em `migrations`, totalizando 58.546 linhas.
- Inspeção de configuração, CI, documentação e diretórios locais gerados; comparação
  também dos 16 arquivos Python encontrados em `outputs`.
- Comparação de arquivos por SHA-256 e de corpos de funções por AST, desconsiderando
  posições, comentários e docstrings. Conferência dos candidatos em seu contexto.
- Busca de referências por nomes, imports e atributos; verificação de definições
  sobrescritas no mesmo escopo e parâmetros de teste literalmente repetidos.
- Dependências instaladas, caches e bytecode não foram tratados como código próprio.
- Não foi feita medição de cobertura nem prova de equivalência comportamental.
  Uma referência estática não prova uso em produção, e sua ausência não prova código morto.

## 1. Cópias locais candidatas à remoção

Os quatro pares abaixo têm conteúdo integralmente idêntico, confirmado por SHA-256.
As cópias em `outputs/refactors` não fazem parte da descoberta de testes configurada
em `pyproject.toml`, que usa `testpaths = ["tests"]`. Não foram encontradas referências
ao diretório dessas cópias no código/documentação mantidos fora de `outputs`.

| Cópia em `outputs/refactors/` | Versão mantida |
| --- | --- |
| `score-verification-2026-11-13/match_score_verification.py` | `src/football_analytics/ingestion/match_score_verification.py` |
| `score-batch-2026-11-13/match_score_batch.py` | `src/football_analytics/ingestion/match_score_batch.py` |
| `score-batch-2026-11-13/test_match_score_batch.py` | `tests/test_match_score_batch.py` |
| `score-batch-2026-11-13/verify_score_batch.py` | `scripts/verify_score_batch.py` |

Recomendação: remover essas quatro cópias se não houver interesse em preservar os
snapshots históricos locais. Isso não exige excluir as versões mantidas. Os demais
arquivos em `outputs/refactors` não foram classificados como idênticos.

## 2. CI com etapas sem implementação

Em `.github/workflows/ci.yml:130–153`, `deploy`, `smoke-test` e `notify` executam
somente `echo` com TODO. Não implantam, não verificam saúde e não notificam.
São placeholders declarados, desabilitados por padrão por variáveis de repositório.

Recomendação: remover esses três jobs e ajustar `docs/analytics/ci-jobs.md` caso o
roteiro não precise mais deles. Se forem mantidos como planejamento explícito,
não contabilizá-los como funcionalidades entregues. A revisão não consultou as
variáveis remotas do repositório nem executou o workflow no GitHub.

## 3. Funções de produção repetidas que ainda têm função

| Local | Repetição confirmada | Tratamento recomendado |
| --- | --- | --- |
| `integrations/statsbomb/ball_recoveries.py:14`, `blocks_and_clearances.py:27`, `creation.py:28`, `goalkeepers.py:39`, `pressures_and_fouls.py:46` | Cinco validadores com corpo igual rejeitam campos explicitamente nulos | Avaliar helper compartilhado, mantendo os validadores registrados e os contratos de cada modelo |
| `integrations/base.py:427`, `:443`, `:505` | Três `validate_related_ids` com corpo igual | Compartilhar a regra de IDs não vazios, preservando sua aplicação aos três modelos |
| `ingestion/pass_statistics.py:32`, `team_pass_statistics.py:32`, `dribble_statistics.py:24`, `team_dribble_statistics.py:24` | Quatro propriedades `completion_pct` com corpo igual | Avaliar helper de percentual com `Decimal`, precisão e arredondamento atuais |
| `ingestion/aerial_statistics.py:25`, `team_aerial_statistics.py:24` | Duas propriedades `win_pct` iguais | Mesmo cuidado com zero no denominador e arredondamento |
| `ingestion/shot_statistics.py:29`, `team_shot_statistics.py:28` | Duas propriedades `shots` iguais | Repetição pequena; extração pode não compensar a abstração adicional |
| `scripts/verify_score_state_defense.py:319` e `verify_score_state_creation.py:219` | Auxiliares locais `check` com corpo igual | Considerar rotina comum para execução e coleta de erros |
| `scripts/verify_score_state_goalkeepers.py:272` e `verify_score_state_complementary.py:243` | Outro par de auxiliares `check` iguais | Mesma oportunidade, preservando os verificadores específicos |

Os caminhos abreviados da tabela pertencem a `src/football_analytics/`, exceto
aqueles iniciados por `scripts/`. As funções `check` dependem de variáveis locais
e de `verify_match` diferentes: não basta excluir uma das definições.

Há também validações semelhantes de identidade, escalação, participação e períodos
em `ingestion/offensive_roster.py` e `ingestion/defensive_roster.py`. A versão
defensiva contém verificações adicionais de hashes, fontes e intervalos. Uma
eventual extração deve preservar essas diferenças; os módulos não são intercambiáveis.

## 4. Preparação de testes duplicada

Estes são exemplos confirmados de auxiliares com corpos iguais:

| Auxiliar | Arquivos em `tests/` |
| --- | --- |
| `make_aerial` | `test_aerial_statistics.py:12`, `test_team_aerial_statistics.py:12` |
| `make_duel` | `test_duel_statistics.py:7`, `test_team_duel_statistics.py:7` |
| `make_dribble` | `test_dribble_statistics.py:12`, `test_team_dribble_statistics.py:11` |
| `make_shot` | `test_shot_statistics.py:7`, `test_team_shot_statistics.py:9` |
| `make_shot` de xG | `test_shot_xg_statistics.py:9`, `test_team_shot_xg_statistics.py:11` |
| `header`, `keeper`, `relation` | `test_player_goalkeeper_statistics.py:15/29/51`, `test_goalkeeper_statistics.py:18/32/54` |
| `event` | `test_possession_metadata.py:15`, `test_possession_timing.py:15`, `test_possession_sequences.py:28` |
| `metadata` | `test_possession_metadata.py:34`, `test_possession_timing.py:34` |
| `header` | `test_creation_links.py:16`, `test_creation_classification.py:15` |
| `pass_action` | `test_creation_links.py:30`, `test_creation_statistics.py:30` |
| `header` | `test_goalkeeper_shot_classification.py:15`, `test_goalkeeper_shot_links.py:15` |
| `relation` | `test_goalkeeper_shot_classification.py:31`, `test_goalkeeper_shot_links.py:52` e os dois arquivos de estatísticas de goleiros acima |
| `source_event` | `test_pressure_metadata.py:12`, `test_ball_control.py:13` |
| `source_event` | `test_blocks_and_clearances.py:14`, `test_pressures_and_fouls.py:15` |

Recomendação: consolidar as fábricas mais extensas em auxiliares de teste compartilhados,
sem remover os cenários. Pequenas fábricas locais podem ser mantidas quando isso
facilitar a leitura e evitar acoplamento entre suítes.

## 5. Testes parecidos que devem ser preservados

- `test_defensive_roster.py:110–162` e `test_offensive_roster.py:108–160` contêm
  seis pares de testes com corpos iguais. Contudo, seus auxiliares `build` e
  `make_inputs` chamam implementações e usam eventos diferentes. É possível
  parametrizar o contrato comum; apagar um lado perde cobertura de uma implementação.
- `test_offensive_summary.py:150` e `test_player_pass_heatmap.py:133` contêm um
  teste com corpo igual, mas os imports/auxiliares locais exercitam funcionalidades
  diferentes. Também não são exclusões justificadas pela igualdade textual.
- Estatísticas por equipe e por jogador possuem contratos distintos. Por exemplo,
  `test_team_aerial_statistics.py:37` verifica que o percentual usa os totais da
  equipe, em vez da média dos percentuais individuais.

Não foram encontradas definições de função/classe sobrescritas no mesmo escopo,
nem entradas AST idênticas nas listas literais de `pytest.mark.parametrize` examinadas.
As 1.451 funções `test_*` possuem `assert` ou chamadas explícitas de verificação,
como `pytest.raises`. Isso afasta testes obviamente vazios, mas não prova que cada
assertion seja suficiente ou que todos os cenários sejam semanticamente únicos.

## 6. Espaço local e arquivos gerados

- `.mypy_cache`: aproximadamente 32 MB; `.pytest_cache`: 256 KB;
  `.ruff_cache`: 444 KB. São candidatos à limpeza e serão recriados pelas ferramentas.
- `.venv`: aproximadamente 290 MB; ambiente de dependências em uso, que exigiria
  reinstalação se removido. Não é código duplicado do projeto.
- `outputs`: aproximadamente 932 MB, incluindo `results` (574 MB), `audits`
  (193 MB), `verifications` (68 MB) e `reviews` (66 MB).

`outputs` é ignorado pelo Git, mas contém fontes auditadas e evidências referenciadas
na documentação. Não há base para classificar todo esse conteúdo como descartável.
Os quatro snapshots idênticos do item 1 são candidatos bem mais específicos.
Os dez `__init__.py` vazios e idênticos em `src` são marcadores de pacote e não
foram classificados como lixo.

## Validação executada e limites

- `ruff check .`: aprovado.
- `python scripts/ci_test_suites.py`: partição válida dos 167 arquivos em seis
  suítes, sem arquivos ausentes ou atribuídos a mais de uma suíte.
- `pytest -q --collect-only`: 2.500 casos coletados, incluindo parametrizações.
- `pytest -q -rs`: **2.484 passaram, 16 ignorados**, com um aviso de depreciação
  do `TestClient`/HTTPX. Os 16 casos dependem de `TEST_DATABASE_URL`, que não
  estava configurada nesta execução. Não foram validados os caminhos PostgreSQL.
- Todos os arquivos Python mantidos foram analisados sintaticamente.

Não foi identificada função de produção seguramente morta pela análise de referências.
Os candidatos sem chamadas nominais eram rotas/handlers FastAPI ou validadores
Pydantic registrados por decorators. Não devem ser removidos com base nessa ausência.
Não foram executados deploy, acesso a serviços externos ou operações no banco principal.

## Ordem sugerida de limpeza

1. Remover os quatro snapshots idênticos, se dispensável seu valor histórico.
2. Limpar caches quando houver necessidade de espaço.
3. Decidir se os três placeholders do CI ainda pertencem ao roteiro.
4. Consolidar fábricas extensas de testes e regras repetidas de validação.
5. Preservar os testes de contratos distintos e verificar a suíte com PostgreSQL
   em qualquer futura refatoração que altere esses caminhos.

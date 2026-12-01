# Frontend · Mesa Tática

Esta pasta contém a interface de estudo de partidas. O piloto começa com
a final Argentina × França e seis telas, **Visão geral**, **Ataque**, **Defesa**, **Drible**, **Goleiros** e **Passes**. O frontend
usa HTML, CSS, JavaScript em módulos e SVG. O FastAPI
serve a interface e a API na mesma origem local.

A navegação temática vem antes dos filtros de equipe, jogador e períodos.
A Visão geral reúne comparação, evolução de xG e um campo que alterna entre
finalizações e rede de passes. A página Ataque amplia o campo e apresenta
os lances relacionados. Os atalhos da comparação preservam o recorte.

O backend é responsável pelas métricas, pela cobertura e pela proveniência.
O frontend consome esses dados e cuida da navegação, dos filtros visíveis
e da apresentação dos gráficos. A integração começa pelos
[contratos da API](../docs/analytics/match-analysis-api.md).

## Abrir o piloto

Com as partidas carregadas no PostgreSQL, suba o Compose da raiz e abra
[localhost:8000/mesa-tatica/](http://localhost:8000/mesa-tatica/). O FastAPI
redireciona a raiz da aplicação para a tela de competições, com acesso a
Partidas e Equipes por edição. Na execução local
via Uvicorn, o mesmo caminho funciona com o banco configurado em `backend/.env`.

A abertura prioriza a final da Copa de 2022. Na ausência dela, a API indica
a primeira partida cadastrada. Em **Escolher partida**, selecione competição e
temporada e filtre por seleção ou fase. A API fornece os metadados disponíveis,
incluindo o placar da disputa de pênaltis quando conhecido. Para 2022, os dados
vêm dos eventos e do catálogo StatsBomb auditados.

Ao trocar de partida, a área de análise é preservada e os filtros da partida
anterior são reiniciados. Outro UUID interno pode ser informado com
`?match=<uuid>`. Equipe, jogador e período são refletidos na URL e acompanham
os atalhos para Ataque. O xG é acumulado na API a partir das finalizações do
recorte. A disputa de pênaltis fica fora dos gráficos. PNG e SVG são gerados
no navegador sob demanda.

Defesa usa os mesmos filtros de equipe, jogador e período. A seleção de ações
pode abrir pelo parâmetro `acao` em `?pagina=defesa`. O campo mostra eventos com
coordenadas e a tabela também contabiliza as ações com localização em revisão.
A rede de passes está disponível como visualização do campo na Visão geral.

`study.js` mantém os filtros e a navegação, `field.js` reúne o desenho do
campo e os controles SVG, e `defense.js` cuida da representação defensiva.

Drible apresenta tentativas, completos, incompletos e aproveitamento no recorte.
O filtro `resultado` afeta o mapa. Clique no marcador para inspecionar os
lances e use a exportação para salvar o recorte exibido.

Goleiros usa os vínculos registrados entre chutes e ações dos goleiros. O
mapa posiciona a origem dos chutes e usa a cor do goleiro. O filtro de
resultado muda o mapa. A tabela mantém os totais de pares do recorte, com
categorias distintas para defesas e vínculos em revisão. Pênaltis durante
o jogo são incluídos, e a disputa após a prorrogação fica fora do recorte.

Passes compara tentativas, completos, não completados, resultados desconhecidos
e aproveitamento. A aba Mapa de passes exibe as origens e destinos registrados
de tentativas das duas equipes e aceita filtro por resultado. A inspeção
mostra as coordenadas na orientação do mapa. A rede mostra uma equipe por vez, com um seletor local
quando a comparação inclui ambas. Um clique em uma conexão ou a seleção
na lista abre os passes que a compõem. A lista inclui conexões sem
coordenadas suficientes para desenhar a linha no campo. Na aba Rede, o seletor
de trechos usa o relógio dentro de cada período. A escalação em campo contém
até 11 jogadores. Os pontos representam origens médias dos passes registrados.
Jogadores sem origem de passe aparecem na escalação e ficam fora do desenho.
O filtro por jogador destaca suas conexões e mantém os companheiros no mapa.

Em Ataque e Goleiros, a aba Vista do gol usa Y e Z do destino registrado.
A visualização separa chutes que terminaram com X = 120 dos que terminaram
em outro plano. Eventos sem altura registrada ficam fora do gráfico e
aparecem na contagem de cobertura da vista.


O seletor de goleiros da Copa 2022 cruza as escalações auditadas do StatsBomb
com a [lista oficial da FIFA](https://fdp.fifa.org/assetspublic/ce44/pdf/SquadLists-English.pdf)
por seleção e camisa. Para outras partidas, usa os goleiros identificados nos
eventos disponíveis. A Vista do gol explicita quando o desfecho é gol e o ponto
de cruzamento da linha está indisponível nas coordenadas.

## Testar o frontend

Com Node.js e Python 3 instalados, execute na pasta `frontend`:

```sh
npm ci
npx playwright install chromium
npm test
```

O Playwright inicia um servidor local para carregar a página no Chromium.
Os testes cobrem o catálogo da tela Início, o seletor de partidas, os rankings
da tela Equipes e as seis abas da análise de partida. As respostas da API são
simuladas para rodar sem o PostgreSQL.

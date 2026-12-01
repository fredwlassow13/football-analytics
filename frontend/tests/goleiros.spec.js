const { readFile } = require('node:fs/promises');
const { expect, test } = require('playwright/test');
const {
  argentina, franca, messi, diMaria, mbappe, giroud,
  contexto, chute, rotaAnalise, urlPartida, simularPartidaComChutes,
} = require('./fixtures/partida-com-chutes');

const urlGoleiros = urlPartida + '&pagina=goleiros';
const goleiros = {
  [argentina]: { player_id: '13', player_name: 'Emiliano Martínez' },
  [franca]: { player_id: '23', player_name: 'Hugo Lloris' },
};
const contextoComGoleiros = {
  ...contexto,
  entities: contexto.entities.map(equipe => ({
    ...equipe,
    lineup: [...equipe.lineup, goleiros[equipe.team_id]],
  })),
  goalkeeper_player_ids: Object.values(goleiros).map(goleiro => goleiro.player_id),
};

function par(indice, equipe, categoria, finalizacao, { destino = null, penalti = false } = {}) {
  return {
    goalkeeper_event_id: 'goleiro-' + indice,
    team_id: equipe,
    player_id: goleiros[equipe].player_id,
    period: finalizacao.period,
    shot: { ...finalizacao, end_location: destino },
    category: categoria,
    is_penalty: penalti,
    issues: categoria === 'review' ? ['vinculo_em_revisao'] : [],
  };
}

const pares = [
  par(601, franca, 'goal_conceded',
    chute('chute-601', argentina, messi, 1, 22, 0.76, 'goal', 34, 22),
    { destino: { x: 120, y: 40, z: 0.8 }, penalti: true }),
  par(602, argentina, 'on_target_save',
    chute('chute-602', franca, mbappe, 1, 31, 0.21, 'saved', 85, 57),
    { destino: { x: 118, y: 41, z: 1.2 } }),
  par(603, argentina, 'off_target_save',
    chute('chute-603', franca, giroud, 2, 3, 0.04, 'saved_off_target', 94, 37),
    { destino: { x: 119, y: 46, z: 1.4 } }),
  par(604, franca, 'other_shot',
    chute('chute-604', argentina, diMaria, 2, 10, 0.1, 'blocked', 87, 48),
    { destino: { x: 93, y: 50, z: 0.6 } }),
  par(605, franca, 'other_shot',
    chute('chute-605', argentina, messi, 2, 19, 0.06, 'off_target', 97, 35),
    { destino: { x: 120, y: 45, z: 1.5 } }),
  par(606, franca, 'review', {
    ...chute('chute-606', argentina, messi, 2, 21, 0.12, 'saved', 94, 42),
    start_location: null,
  }),
];

function paresDoRecorte(query) {
  const equipe = query.get('team_id');
  const jogador = query.get('player_id');
  const periodos = query.getAll('period');
  return pares.filter(item =>
    (!equipe || item.team_id === equipe) &&
    (!jogador || item.player_id === jogador) &&
    (!periodos.length || periodos.includes(String(item.period)))
  );
}

function linhaResumo(equipe, jogador, items) {
  const categorias = {
    on_target_saves: 'on_target_save',
    off_target_saves: 'off_target_save',
    shot_goals_conceded: 'goal_conceded',
    other_shots: 'other_shot',
    review_pairs: 'review',
  };
  const totais = { pair_count: items.length };
  for (const [metrica, categoria] of Object.entries(categorias)) {
    totais[metrica] = items.filter(item => item.category === categoria).length;
  }
  return {
    team_id: equipe,
    player_id: jogador,
    values: Object.entries(totais).map(([metrica, value]) => ({
      metric_id: 'goalkeepers.counts.' + metrica,
      value,
      review_reasons: metrica === 'review_pairs' && value ? ['vinculo_em_revisao'] : [],
    })),
  };
}

test.beforeEach(async ({ page }) => {
  await simularPartidaComChutes(page);
  await page.route(rotaAnalise + '/context', route => route.fulfill({ json: contextoComGoleiros }));
  await page.route(
    url => url.pathname === rotaAnalise + '/summary' && url.searchParams.get('view') === 'goalkeepers',
    route => {
      const query = new URL(route.request().url()).searchParams;
      const equipe = query.get('team_id');
      const items = paresDoRecorte(query);
      const rows = (equipe ? [equipe] : [argentina, franca]).map(id =>
        linhaResumo(id, query.get('player_id'), items.filter(item => item.team_id === id))
      );
      return route.fulfill({ json: { rows } });
    },
  );
  await page.route(rotaAnalise + '/goalkeeper-map?*', route => {
    const query = new URL(route.request().url()).searchParams;
    return route.fulfill({ json: { items: paresDoRecorte(query) } });
  });
});

test('mostra a cobertura e os totais de goleiros e permite inspecionar lances agrupados', async ({ page }) => {
  await page.goto(urlPartida);
  const aba = page.getByRole('button', { name: 'Goleiros', exact: true });
  await aba.click();

  await expect(aba).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveURL(url => url.searchParams.get('pagina') === 'goleiros');
  await expect(page.getByRole('heading', { name: 'Chutes enfrentados' })).toBeVisible();
  await expect(page.getByRole('row', { name: /^Pares chute–goleiro/ }).getByRole('cell')).toHaveText(['2', '4']);
  await expect(page.getByRole('row', { name: /^Defesas no alvo/ }).getByRole('cell')).toHaveText(['1', '0']);
  await expect(page.getByRole('row', { name: /^Defesas fora do alvo/ }).getByRole('cell')).toHaveText(['1', '0']);
  await expect(page.getByRole('row', { name: /^Gols sofridos/ }).getByRole('cell')).toHaveText(['0', '1']);
  await expect(page.getByRole('row', { name: /^Pares em revisão/ }).getByRole('cell')).toHaveText(['0', '1']);
  await expect(page.getByText(/Há vínculos ou registros em revisão/)).toBeVisible();
  await expect(page.getByText(/5 no mapa .*1 sem localização válida/)).toBeVisible();

  const campo = page.getByRole('group', { name: 'Campo de jogo' });
  const agrupados = campo.getByRole('button', { name: '2 eventos próximos' });
  await agrupados.click();
  await expect(agrupados).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#goalkeepers-events').getByRole('listitem')).toHaveText([
    '23′ · França · Hugo Lloris · Gol sofrido · Chute de Lionel Messi · Pênalti · 0,76 xG',
    '32′ · Argentina · Emiliano Martínez · Defesa no alvo · Chute de Kylian Mbappé · 0,21 xG',
  ]);
});

test('restringe o seletor a goleiros e filtra as defesas pelo goleiro escolhido', async ({ page }) => {
  await page.goto(urlGoleiros);
  const jogador = page.getByRole('combobox', { name: 'Jogador', exact: true });
  await expect(jogador.getByRole('option')).toHaveText(['Todos os goleiros', 'Emiliano Martínez', 'Hugo Lloris']);
  await Promise.all([
    page.waitForRequest(request => {
      const url = new URL(request.url());
      return url.pathname === rotaAnalise + '/goalkeeper-map' &&
        url.searchParams.get('player_id') === goleiros[argentina].player_id;
    }),
    jogador.selectOption({ label: 'Emiliano Martínez' }),
  ]);

  await expect(page.getByRole('combobox', { name: 'Equipe', exact: true })).toHaveValue(argentina);
  await expect(jogador.getByRole('option')).toHaveText(['Todos os goleiros', 'Emiliano Martínez']);
  await expect(page.getByRole('table').getByRole('columnheader')).toHaveText(['Indicador', 'Emiliano Martínez']);
  await expect(page.getByRole('row', { name: /^Pares chute–goleiro/ }).getByRole('cell')).toHaveText(['2']);
  const campo = page.getByRole('group', { name: 'Campo de jogo' });
  await expect(campo.getByRole('button', { name: /Emiliano Martínez/ })).toHaveCount(2);
  await expect(campo.getByRole('button', { name: /Hugo Lloris/ })).toHaveCount(0);
});

test('filtra por defesa e por desfecho de outros chutes sem alterar os totais', async ({ page }) => {
  await page.goto(urlGoleiros);
  const filtro = page.getByRole('combobox', { name: 'Resultado no mapa' });
  const campo = page.getByRole('group', { name: 'Campo de jogo' });
  await filtro.selectOption({ label: 'Defesas fora do alvo' });
  await expect(campo.getByRole('button')).toHaveCount(1);
  await expect(campo.getByRole('button', { name: /Defesa fora do alvo · Chute de Olivier Giroud/ })).toBeVisible();

  await filtro.selectOption({ label: 'Bloqueados' });
  await expect(campo.getByRole('button')).toHaveCount(1);
  await expect(campo.getByRole('button', { name: /Outro chute enfrentado.*Resultado do chute: bloqueado/ }))
    .toBeVisible();
  await expect(page.getByRole('row', { name: /^Bloqueados/ }).getByRole('cell')).toHaveText(['0', '1']);
  await expect(page.getByRole('row', { name: /^Para fora/ }).getByRole('cell')).toHaveText(['0', '1']);
  await expect(page.getByRole('row', { name: /^Pares chute–goleiro/ }).getByRole('cell')).toHaveText(['2', '4']);
  await expect(page).toHaveURL(url => url.searchParams.get('resultado') === 'blocked');

  await page.reload();
  await expect(filtro).toHaveValue('blocked');
  await expect(campo.getByRole('button', { name: /Resultado do chute: bloqueado/ })).toBeVisible();
});

test('sinaliza a contagem de outros chutes quando faltam pares para detalhar os desfechos', async ({ page }) => {
  await page.route(rotaAnalise + '/goalkeeper-map?*', route =>
    route.fulfill({ json: { items: pares.filter(item => item.shot.shot.outcome !== 'off_target') } })
  );
  await page.goto(urlGoleiros);

  await expect(page.getByRole('row', { name: /^Bloqueados/ }).getByRole('cell'))
    .toHaveText(['0', '— (incompleto)']);
  await expect(page.getByRole('row', { name: /^Para fora/ }).getByRole('cell'))
    .toHaveText(['0', '— (incompleto)']);
  await expect(page.getByRole('row', { name: /^Gols sofridos/ }).getByRole('cell')).toHaveText(['0', '1']);
});

test('exibe os destinos na Vista do gol e permite inspecionar o pênalti sofrido', async ({ page }) => {
  await page.goto(urlGoleiros);
  const vistas = page.getByRole('group', { name: 'Visualização de goleiros' });
  const vistaDoGol = vistas.getByRole('button', { name: 'Vista do gol' });
  await vistaDoGol.click();

  const gol = page.getByRole('group', { name: 'Vista frontal do gol, posição lateral Y e altura Z' });
  await expect(gol.getByText('Na linha do gol (X = 120) · 2', { exact: true })).toBeVisible();
  await expect(gol.getByText('Fora do plano da linha do gol (X ≠ 120) · 3', { exact: true })).toBeVisible();
  await expect(page.getByText(/5 de 6 chutes com altura registrada · 1 sem coordenadas finais completas/))
    .toBeVisible();

  await page.getByRole('combobox', { name: 'Resultado no mapa' }).selectOption({ label: 'Gols sofridos' });
  const penalti = gol.getByRole('button', { name: /Hugo Lloris · Gol sofrido.*Pênalti/ });
  await penalti.click();
  await expect(gol.getByRole('button')).toHaveCount(1);
  await expect(penalti).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#goalkeepers-events').getByRole('listitem'))
    .toHaveText(/Gol sofrido.*Pênalti.*X 120 · Y 40 · Z 0,8/);
  await expect(page).toHaveURL(url =>
    url.searchParams.get('visao') === 'gol' && url.searchParams.get('resultado') === 'goal_conceded'
  );
  await page.reload();
  await expect(vistaDoGol).toHaveAttribute('aria-pressed', 'true');
  await expect(penalti).toBeVisible();
});

test('exporta a Vista do gol dos goleiros em SVG e PNG', async ({ page }) => {
  await page.goto(urlGoleiros + '&visao=gol');
  const exportar = page.getByLabel('Exportar mapa de goleiros');
  const [svg] = await Promise.all([
    page.waitForEvent('download'),
    exportar.getByRole('button', { name: 'SVG' }).click(),
  ]);
  expect(svg.suggestedFilename()).toBe('vista-do-gol-goleiros.svg');
  const conteudoSvg = await readFile(await svg.path(), 'utf8');
  expect(conteudoSvg).toContain('Vista frontal do gol');
  expect(conteudoSvg).toContain('5 de 6 chutes com altura registrada');

  const [png] = await Promise.all([
    page.waitForEvent('download'),
    exportar.getByRole('button', { name: 'PNG' }).click(),
  ]);
  expect(png.suggestedFilename()).toBe('vista-do-gol-goleiros.png');
  const conteudoPng = await readFile(await png.path());
  expect(conteudoPng.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
});

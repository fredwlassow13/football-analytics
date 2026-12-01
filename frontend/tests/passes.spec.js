const { readFile } = require('node:fs/promises');
const { expect, test } = require('playwright/test');
const {
  argentina, franca, messi, diMaria, mbappe, giroud,
  contexto, rotaAnalise, urlPartida, simularPartidaComChutes,
} = require('./fixtures/partida-com-chutes');

const urlPasses = urlPartida + '&pagina=passes';
const alvarez = '14';
const contextoDePasses = {
  ...contexto,
  entities: contexto.entities.map(equipe => equipe.team_id === argentina
    ? { ...equipe, lineup: [...equipe.lineup, { player_id: alvarez, player_name: 'Julián Álvarez' }] }
    : equipe),
};

function passe(id, equipe, jogador, destinatario, periodo, minuto, resultado, origem, destino) {
  return {
    external_event_id: '00000000-0000-4000-8000-' + String(id).padStart(12, '0'),
    external_team_id: equipe,
    external_player_id: jogador,
    period: periodo,
    timestamp_ms: minuto * 60_000,
    start_location: origem,
    end_location: destino,
    pass_details: { outcome: resultado, external_recipient_player_id: destinatario },
  };
}

const messiParaDiMaria = [
  passe(701, argentina, messi, diMaria, 1, 4, 'complete', { x: 36, y: 20 }, { x: 59, y: 34 }),
  passe(702, argentina, messi, diMaria, 1, 8, 'complete', { x: 44, y: 24 }, { x: 67, y: 40 }),
];
const diMariaParaMessi = passe(703, argentina, diMaria, messi, 1, 10, 'complete', { x: 62, y: 36 }, { x: 54, y: 21 });
const messiParaAlvarez = passe(704, argentina, messi, alvarez, 1, 12, 'complete', { x: 40, y: 22 }, null);
const passeParaFora = passe(705, franca, mbappe, null, 1, 15, 'out', { x: 90, y: 55 }, { x: 106, y: 70 });
const passeDesconhecido = passe(706, franca, giroud, null, 1, 20, 'unknown', null, { x: 80, y: 35 });
const passeDaFranca = passe(707, franca, mbappe, giroud, 2, 5, 'complete', { x: 70, y: 30 }, { x: 90, y: 38 });
const eventos = [...messiParaDiMaria, diMariaParaMessi, messiParaAlvarez, passeParaFora, passeDesconhecido, passeDaFranca];

function no(jogador, x, y, eventos) {
  return { external_player_id: jogador, mean_x: x, mean_y: y, external_event_ids: eventos.map(item => item.external_event_id) };
}

function conexao(remetente, destinatario, eventos) {
  return {
    external_sender_player_id: remetente,
    external_recipient_player_id: destinatario,
    external_event_ids: eventos.map(item => item.external_event_id),
  };
}

function trecho(periodo, jogadores, nodes = [], connections = []) {
  const inicio = (periodo - 1) * 2_700_000;
  return {
    lineup: {
      window: { period: periodo, number_in_period: 1, start_elapsed_ms: inicio, end_elapsed_ms: inicio + 2_700_000 },
      players: jogadores.map(external_player_id => ({ external_player_id })),
    },
    nodes,
    connections,
  };
}

const redes = {
  [argentina]: [
    trecho(1, [messi, diMaria, alvarez], [
      no(messi, 40, 22, [...messiParaDiMaria, messiParaAlvarez]),
      no(diMaria, 62, 36, [diMariaParaMessi]),
    ], [
      conexao(diMaria, messi, [diMariaParaMessi]),
      conexao(messi, diMaria, messiParaDiMaria),
      conexao(messi, alvarez, [messiParaAlvarez]),
    ]),
    trecho(2, [messi, diMaria, alvarez]),
  ],
  [franca]: [trecho(2, [mbappe, giroud], [no(mbappe, 70, 30, [passeDaFranca])],
    [conexao(mbappe, giroud, [passeDaFranca])])],
};

function eventosDoRecorte(query) {
  const equipe = query.get('team_id');
  const jogador = query.get('player_id');
  const periodos = query.getAll('period');
  return eventos.filter(item =>
    (!equipe || item.external_team_id === equipe) &&
    (!jogador || item.external_player_id === jogador) &&
    (!periodos.length || periodos.includes(String(item.period)))
  );
}

function linhaResumo(team_id, player_id, itens) {
  const completed = itens.filter(item => item.pass_details.outcome === 'complete').length;
  const unknown = itens.filter(item => item.pass_details.outcome === 'unknown').length;
  const metricas = { attempted: itens.length, completed, not_completed: itens.length - completed - unknown, unknown };
  return {
    team_id,
    player_id,
    values: [
      ...Object.entries(metricas).map(([id, value]) => ({ metric_id: 'passes.' + id, value })),
      { metric_id: 'passes.completion_pct', value: itens.length ? completed * 100 / itens.length : null, unit: 'percent' },
    ],
  };
}

test.beforeEach(async ({ page }) => {
  await simularPartidaComChutes(page);
  await page.route(rotaAnalise + '/context', route => route.fulfill({ json: contextoDePasses }));
  await page.route(
    url => url.pathname === rotaAnalise + '/summary' && url.searchParams.get('view') === 'passes',
    route => {
      const query = new URL(route.request().url()).searchParams;
      const equipe = query.get('team_id');
      const itens = eventosDoRecorte(query);
      const rows = (equipe ? [equipe] : [argentina, franca]).map(id =>
        linhaResumo(id, query.get('player_id'), itens.filter(item => item.external_team_id === id))
      );
      return route.fulfill({ json: { rows } });
    },
  );
  await page.route(
    url => url.pathname === rotaAnalise + '/events' && url.searchParams.get('event_type') === 'Pass',
    route => {
      const items = eventosDoRecorte(new URL(route.request().url()).searchParams);
      return route.fulfill({ json: { items, total: items.length, limit: 500, offset: 0 } });
    },
  );
  await page.route(rotaAnalise + '/pass-network-windows?*', route => {
    const query = new URL(route.request().url()).searchParams;
    const periodos = query.getAll('period');
    const items = (redes[query.get('team_id')] || []).filter(item =>
      !periodos.length || periodos.includes(String(item.lineup.window.period))
    );
    return route.fulfill({ json: { items } });
  });
});

test('mostra totais, cobertura de coordenadas e detalhes de um passe clicado no mapa', async ({ page }) => {
  await page.goto(urlPartida);
  const aba = page.getByRole('button', { name: 'Passes', exact: true });
  await aba.click();

  await expect(aba).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Mapa de passes' })).toBeVisible();
  await expect(page.getByRole('row', { name: /^Tentados/ }).getByRole('cell')).toHaveText(['4', '3']);
  await expect(page.getByRole('row', { name: /^Completos/ }).getByRole('cell')).toHaveText(['4', '1']);
  await expect(page.getByRole('row', { name: /^Não completados/ }).getByRole('cell')).toHaveText(['0', '1']);
  await expect(page.getByRole('row', { name: /^Resultado desconhecido/ }).getByRole('cell')).toHaveText(['0', '1']);
  await expect(page.getByRole('row', { name: /^Aproveitamento/ }).getByRole('cell')).toHaveText(['100%', '33,33%']);
  await expect(page.getByText(/6 de 7 passes no mapa · 1 sem origem válida · 1 exibidos só pela origem/)).toBeVisible();

  const marcador = page.locator(`[data-pass-event="${passeParaFora.external_event_id}"]`);
  await marcador.locator('circle').click();
  const seletor = page.getByRole('combobox', { name: 'Inspecionar passe' });
  await expect(seletor).toHaveValue(passeParaFora.external_event_id);
  await expect(marcador).toHaveAttribute('aria-pressed', 'true');
  const detalhes = page.locator('#passes-events');
  await expect(detalhes.getByRole('listitem')).toHaveText([
    'Destinatário: não identificado', 'Origem no mapa (x, y): 30, 25', 'Destino no mapa (x, y): 14, 10',
  ]);

  await seletor.selectOption(passeDesconhecido.external_event_id);
  await expect(detalhes.getByRole('heading')).toHaveText('21′ · Olivier Giroud · Resultado desconhecido');
  await expect(detalhes.getByRole('listitem')).toHaveText([
    'Destinatário: não identificado', 'Origem no mapa (x, y): não disponível', 'Destino no mapa (x, y): 40, 45',
  ]);
});

test('separa passes não completados de desconhecidos no mapa sem alterar a tabela', async ({ page }) => {
  await page.goto(urlPasses);
  const filtro = page.getByRole('combobox', { name: 'Resultado no mapa' });
  const seletor = page.getByRole('combobox', { name: 'Inspecionar passe' });
  await filtro.selectOption({ label: 'Não completados' });
  await expect(seletor.getByRole('option')).toHaveText(['Escolher passe', '16′ · Kylian Mbappé · Para fora']);
  await expect(page.getByText(/1 de 1 passes no mapa/)).toBeVisible();

  await filtro.selectOption({ label: 'Desconhecidos' });
  await expect(seletor.getByRole('option')).toHaveText(['Escolher passe', '21′ · Olivier Giroud · Resultado desconhecido']);
  await expect(page.getByText('0 de 1 passes no mapa · 1 sem origem válida', { exact: true })).toBeVisible();
  await expect(page.getByRole('row', { name: /^Tentados/ }).getByRole('cell')).toHaveText(['4', '3']);
  await expect(page).toHaveURL(url => url.searchParams.get('resultado') === 'unknown');
  await page.reload();
  await expect(filtro).toHaveValue('unknown');
});

test('inspeciona uma conexão na rede e outra que só aparece na lista', async ({ page }) => {
  await page.goto(urlPasses + '&visao=rede');
  const campo = page.getByRole('group', { name: 'Campo de jogo' });
  const desenhada = campo.getByRole('button', { name: 'Lionel Messi → Ángel Di María · 2 passes' });
  await desenhada.click();
  const detalhes = page.locator('#passes-events');
  await expect(desenhada).toHaveAttribute('aria-pressed', 'true');
  await expect(detalhes.getByRole('listitem')).toHaveText([
    '5′ · Lionel Messi · Destino: Ángel Di María · Completo',
    '9′ · Lionel Messi · Destino: Ángel Di María · Completo',
  ]);
  const seletor = page.getByRole('combobox', { name: 'Inspecionar conexão' });
  await expect(seletor.getByRole('option').nth(1)).toHaveText('Lionel Messi → Ángel Di María · 2 passes');
  await expect(seletor.locator('option:checked')).toHaveText('Lionel Messi → Ángel Di María · 2 passes');

  await expect(campo.getByRole('button', { name: /Julián Álvarez/ })).toHaveCount(0);
  await seletor.selectOption({ label: 'Lionel Messi → Julián Álvarez · 1 passe' });
  await expect(detalhes.getByRole('listitem')).toHaveText(['13′ · Lionel Messi · Destino: Julián Álvarez · Completo']);
  await expect(desenhada).toHaveAttribute('aria-pressed', 'false');
  await page.getByText('Escalação em campo no trecho', { exact: true }).click();
  await expect(page.getByText('Julián Álvarez · sem posição média', { exact: true })).toBeVisible();
});

test('alterna para a rede e preserva a equipe e o trecho ao recarregar', async ({ page }) => {
  await page.goto(urlPasses);
  const visao = page.getByRole('group', { name: 'Visualização de passes' });
  const rede = visao.getByRole('button', { name: 'Rede de passes' });
  await rede.click();
  const janela = page.getByRole('combobox', { name: 'Trecho' });
  await janela.selectOption({ label: '2º tempo · Trecho 1 · 0:00–45:00 · Sem passes' });
  await expect(page.getByRole('combobox', { name: 'Inspecionar conexão' })).toBeDisabled();
  await expect(page.getByText(/Argentina · 2º tempo .*0 tentativas/)).toBeVisible();

  const equipe = page.getByRole('combobox', { name: 'Equipe da rede' });
  await equipe.selectOption({ label: 'França' });
  await expect(page.getByText(/França · 2º tempo .*1 tentativa/)).toBeVisible();
  await expect(page).toHaveURL(url =>
    url.searchParams.get('visao') === 'rede' && url.searchParams.get('rede_equipe') === franca &&
    url.searchParams.get('trecho') === '2-1'
  );
  await page.reload();
  await expect(rede).toHaveAttribute('aria-pressed', 'true');
  await expect(equipe).toHaveValue(franca);
  await expect(janela).toHaveValue('2-1');
  await expect(page.getByRole('combobox', { name: 'Inspecionar conexão' })).toBeEnabled();
});

test('mantém os passes recebidos na inspeção quando um jogador está selecionado', async ({ page }) => {
  await page.goto(urlPasses + '&visao=rede');
  await page.getByRole('combobox', { name: 'Jogador', exact: true }).selectOption({ label: 'Lionel Messi' });
  await expect(page.getByRole('table').getByRole('columnheader')).toHaveText(['Indicador', 'Lionel Messi']);
  await expect(page.getByRole('combobox', { name: 'Equipe da rede' })).toBeHidden();

  const entrada = 'Ángel Di María → Lionel Messi · 1 passe';
  await page.getByRole('combobox', { name: 'Inspecionar conexão' }).selectOption({ label: entrada });
  await expect(page.getByRole('group', { name: 'Campo de jogo' }).getByRole('button', { name: entrada }))
    .toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#passes-events').getByRole('listitem'))
    .toHaveText(['11′ · Ángel Di María · Destino: Lionel Messi · Completo']);
});

test('exporta o mapa filtrado em SVG e a rede em PNG', async ({ page }) => {
  await page.goto(urlPasses + '&resultado=not_completed');
  await page.getByRole('combobox', { name: 'Inspecionar passe' }).selectOption(passeParaFora.external_event_id);
  const exportar = page.getByLabel('Exportar visualização de passes');
  const [svg] = await Promise.all([
    page.waitForEvent('download'),
    exportar.getByRole('button', { name: 'SVG' }).click(),
  ]);
  expect(svg.suggestedFilename()).toBe('mapa-de-passes.svg');
  const conteudoSvg = await readFile(await svg.path(), 'utf8');
  expect(conteudoSvg).toContain('Não completados');
  expect(conteudoSvg).toContain('16′ · Kylian Mbappé · Para fora');
  expect(conteudoSvg).not.toContain('Olivier Giroud');

  await page.getByRole('button', { name: 'Rede de passes', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Rede de passes' })).toBeVisible();
  const [png] = await Promise.all([
    page.waitForEvent('download'),
    exportar.getByRole('button', { name: 'PNG' }).click(),
  ]);
  expect(png.suggestedFilename()).toBe('rede-de-passes.png');
  const conteudoPng = await readFile(await png.path());
  expect(conteudoPng.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
});

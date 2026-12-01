const { readFile } = require('node:fs/promises');
const { expect, test } = require('playwright/test');
const {
  argentina, diMaria, chutes, chute, urlPartida, simularPartidaComChutes,
} = require('./fixtures/partida-com-chutes');

const [gol, defendido, paraFora, bloqueado] = chutes;
const golForaDoPlano = {
  ...chute('00000000-0000-4000-8000-000000000309', argentina, diMaria, 2, 30, 0.20, 'goal', 103, 38),
  end_location: { x: 118, y: 38, z: 1.2 },
};
const chutesDeAtaque = [
  { ...gol, end_location: { x: 120, y: 40, z: 0.5 } },
  { ...defendido, start_location: gol.start_location, end_location: { x: 114, y: 38, z: 1.2 } },
  { ...paraFora, end_location: { x: 120, y: 46, z: 2.2 } },
  { ...bloqueado, end_location: { x: 99, y: 52, z: null } },
  golForaDoPlano,
];

const urlAtaque = urlPartida + '&pagina=ataque';

test.beforeEach(async ({ page }) => {
  await simularPartidaComChutes(page, chutesDeAtaque);
});

test('abre Ataque e sincroniza a seleção entre o mapa e a lista de finalizações', async ({ page }) => {
  await page.goto(urlPartida);
  const ataque = page.getByRole('button', { name: 'Ataque', exact: true });
  await ataque.click();

  await expect(ataque).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveURL(url => url.searchParams.get('pagina') === 'ataque');
  await expect(page.getByRole('heading', { name: 'Mapa de finalizações' })).toBeVisible();
  await expect(page.getByText('Argentina 4 · França 1', { exact: true })).toBeVisible();

  const campo = page.getByRole('group', { name: 'Campo de jogo' });
  const lista = page.locator('#shot-list');
  const marcadorAgrupado = campo.getByRole('button', { name: '2 finalizações no mesmo ponto' });
  await marcadorAgrupado.click();
  await expect(page.getByRole('heading', { name: '2 finalizações no mesmo ponto' })).toBeVisible();
  await expect(lista.getByRole('button', { name: /28′.*Lionel Messi.*Gol/ }))
    .toHaveAttribute('aria-pressed', 'true');

  const chuteDefendido = lista.getByRole('button', { name: /56′.*Lionel Messi.*Defendido/ });
  await chuteDefendido.click();
  await expect(marcadorAgrupado).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#map-note')).toHaveText('56′ · Lionel Messi · Defendido · 0,1 xG');

  const chuteParaFora = lista.getByRole('button', { name: /66′.*Kylian Mbappé.*Para fora/ });
  await chuteParaFora.click();
  await expect(campo.getByRole('button', { name: /66′.*Kylian Mbappé.*Para fora/ }))
    .toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { name: '2 finalizações no mesmo ponto' })).toBeHidden();
});

test('filtra por desfecho, preserva os totais e mostra quando o recorte fica vazio', async ({ page }) => {
  await page.goto(urlAtaque);
  const desfecho = page.getByRole('combobox', { name: 'Desfecho do chute' });
  const campo = page.getByRole('group', { name: 'Campo de jogo' });
  const lista = page.locator('#shot-list');

  await desfecho.selectOption({ label: 'Defendido' });
  await expect(campo.getByRole('button')).toHaveCount(1);
  await expect(lista.getByRole('button')).toHaveCount(1);
  await expect(lista.getByRole('button', { name: /Lionel Messi.*Defendido/ })).toBeVisible();
  await expect(page.getByText('Totais de todos os desfechos: Argentina 4 · França 1')).toBeVisible();
  await expect(page).toHaveURL(url => url.searchParams.get('resultado') === 'saved');

  await page.reload();
  await expect(desfecho).toHaveValue('saved');
  await desfecho.selectOption({ label: 'Na trave' });
  await expect(campo.getByRole('button')).toHaveCount(0);
  await expect(lista.getByText('Nenhum chute observado neste recorte.')).toBeVisible();
  await expect(page.getByText('Sem finalizações no recorte.')).toBeVisible();
});

test('restringe o mapa aos chutes ao alvo ao usar o atalho da Visão geral', async ({ page }) => {
  await page.goto(urlPartida);
  await page.getByRole('button', { name: 'Chutes ao alvo', exact: true }).click();

  await expect(page.getByRole('heading', { name: 'Chutes ao alvo', exact: true })).toBeVisible();
  await expect(page.getByText('Argentina 3 · França 0', { exact: true })).toBeVisible();
  const desfecho = page.getByRole('combobox', { name: 'Desfecho do chute' });
  await expect(desfecho.getByRole('option', { name: 'Para fora', exact: true })).toHaveJSProperty('disabled', true);
  await expect(desfecho.getByRole('option', { name: 'Bloqueado', exact: true })).toHaveJSProperty('disabled', true);
  const lista = page.locator('#shot-list');
  await expect(lista.getByRole('button')).toHaveCount(3);
  await expect(lista.getByRole('button', { name: /Para fora|Bloqueado/ })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Campo de jogo' })
    .getByRole('button', { name: /Para fora|Bloqueado/ })).toHaveCount(0);
});

test('mostra a cobertura da Vista do gol e permite inspecionar destinos agrupados', async ({ page }) => {
  await page.goto(urlAtaque);
  const vistas = page.getByRole('group', { name: 'Visualização de ataque' });
  const vistaDoGol = vistas.getByRole('button', { name: 'Vista do gol' });
  await vistaDoGol.click();

  const golFrontal = page.getByRole('group', { name: 'Vista frontal do gol, posição lateral Y e altura Z' });
  await expect(golFrontal.getByText('Na linha do gol (X = 120) · 2', { exact: true })).toBeVisible();
  await expect(golFrontal.getByText('Fora do plano da linha do gol (X ≠ 120) · 2', { exact: true })).toBeVisible();
  await expect(page.getByText(/4 de 5 chutes com altura registrada.*1 sem coordenadas finais completas/))
    .toBeVisible();
  await expect(page.getByText(/1 gol sem ponto de cruzamento verificável/)).toBeVisible();
  await expect(page).toHaveURL(url => url.searchParams.get('visao') === 'gol');

  const destinos = golFrontal.getByRole('button', { name: '2 chutes nesta posição Y/Z' });
  await destinos.click();
  await expect(destinos).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('heading', { name: 'Destinos selecionados' })).toBeVisible();
  await expect(page.getByText(/Lionel Messi.*Defendido.*X 114 · Y 38 · Z 1,2/)).toBeVisible();
  await expect(page.getByText(/Ángel Di María.*X 118 · Y 38 · Z 1,2.*ponto de cruzamento da linha indisponível/))
    .toBeVisible();

  await page.reload();
  await expect(vistaDoGol).toHaveAttribute('aria-pressed', 'true');
  await expect(golFrontal).toBeVisible();
  await vistas.getByRole('button', { name: 'Mapa de finalizações' }).click();
  await expect(page.getByRole('group', { name: 'Campo de jogo' })).toBeVisible();
  await expect(page).toHaveURL(url => !url.searchParams.has('visao'));
});

test('exporta a Vista do gol em SVG e PNG', async ({ page }) => {
  await page.goto(urlAtaque + '&visao=gol');
  const exportar = page.getByLabel('Exportar campo');

  const [svg] = await Promise.all([
    page.waitForEvent('download'),
    exportar.getByRole('button', { name: 'SVG' }).click(),
  ]);
  expect(svg.suggestedFilename()).toBe('vista-do-gol-ataque.svg');
  const conteudoSvg = await readFile(await svg.path(), 'utf8');
  expect(conteudoSvg).toContain('Vista frontal do gol');
  expect(conteudoSvg).toContain('4 de 5 chutes com altura registrada');

  const [png] = await Promise.all([
    page.waitForEvent('download'),
    exportar.getByRole('button', { name: 'PNG' }).click(),
  ]);
  expect(png.suggestedFilename()).toBe('vista-do-gol-ataque.png');
  const conteudoPng = await readFile(await png.path());
  expect(conteudoPng.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
});

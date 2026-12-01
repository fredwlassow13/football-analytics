import {html} from './field.js';

const status = document.getElementById('catalogue-status');
const retry = document.getElementById('catalogue-retry');
const catalogue = document.getElementById('catalogue');
const list = document.getElementById('competition-list');

function competitionName(name) {
  return ({'Copa America':'Copa América', 'FIFA World Cup':'Copa do Mundo'})[name] ?? name;
}

function entry(edition) {
  const item = html('li');
  const identity = html('div');
  const year = html('p',edition.season_name);
  year.className = 'competition-season';
  identity.append(year,html('h3',competitionName(edition.competition_name)));
  const links = html('div');
  links.className = 'competition-links';
  const params = new URLSearchParams({temporada:edition.season_id});
  for (const [label, href] of [
    ['Partidas','./?' + params + '&escolher=1'],
    ['Equipes','equipes.html?' + params],
  ]) {
    const link = html('a',label);
    link.href = href;
    link.setAttribute('aria-label',label + ' · ' + competitionName(edition.competition_name) +
      ' ' + edition.season_name);
    links.append(link);
  }
  item.append(identity,links);
  return item;
}

async function loadCatalogue() {
  status.hidden = false;
  status.textContent = 'Carregando competições…';
  retry.hidden = true;
  try {
    const response = await fetch('/api/v1/matches/seasons');
    if (!response.ok) throw new Error('Catálogo indisponível');
    const editions = await response.json();
    if (!editions.length) {
      status.textContent = 'Nenhuma competição com partidas disponíveis.';
      return;
    }
    list.replaceChildren(...editions.map(entry));
    catalogue.hidden = false;
    status.hidden = true;
  } catch {
    status.textContent = 'Não foi possível carregar as competições.';
    retry.hidden = false;
  }
}

retry.addEventListener('click', loadCatalogue);
loadCatalogue();

const stages = {
  'Group Stage': 'Fase de grupos',
  'Round of 16': 'Oitavas de final',
  'Quarter-finals': 'Quartas de final',
  'Semi-finals': 'Semifinais',
  '3rd Place Final': 'Disputa pelo terceiro lugar',
  Final: 'Final',
};
const dateFormat = new Intl.DateTimeFormat('pt-BR', {timeZone:'UTC'});

export const matchStageLabel = (stage) => stages[stage] ?? stage ?? 'Fase não informada';
export const formatMatchDate = (date) => dateFormat.format(new Date(date));

function searchText(text) {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR').trim();
}

export async function loadMatchPicker({api, match}) {
  const form = document.getElementById('match-picker-form');
  const competition = document.getElementById('match-competition');
  const season = document.getElementById('match-season');
  const search = document.getElementById('match-search');
  const stage = document.getElementById('match-stage');
  const choice = document.getElementById('match-choice');
  const submit = form.querySelector('button[type=submit]');
  const count = document.getElementById('match-count');
  const seasons = await api('/api/v1/matches/seasons');
  const competitions = new Map(seasons.map((item) => [item.competition_id, item.competition_name]));
  competition.replaceChildren(...[...competitions].map(([id, name]) => new Option(name, id)));
  competition.value = match.competition_id;
  competition.disabled = competitions.size < 2;
  let matches = [];
  let request;

  function updateSeasons(preferred) {
    season.replaceChildren(...seasons.filter((item) => item.competition_id === competition.value)
      .map((item) => new Option(item.season_name, item.season_id)));
    if ([...season.options].some((option) => option.value === preferred)) season.value = preferred;
    season.disabled = season.options.length < 2;
  }

  async function updateMatches(preferred) {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    submit.disabled = choice.disabled = stage.disabled = true;
    choice.replaceChildren();
    matches = [];
    count.textContent = 'Consultando partidas…';
    const query = new URLSearchParams({season_id:season.value, limit:100});
    try {
      const first = await api('/api/v1/matches?' + query, controller.signal);
      const items = [...first.items];
      for (let offset = first.limit; offset < first.total; offset += first.limit) {
        query.set('offset', offset);
        const page = await api('/api/v1/matches?' + query, controller.signal);
        items.push(...page.items);
      }
      if (controller.signal.aborted) return;
      matches = items.map((item) => {
        const home = item.home_team_display_name || item.home_team_name;
        const away = item.away_team_display_name || item.away_team_name;
        const score = item.home_score == null || item.away_score == null ? '×' :
          item.home_score + '–' + item.away_score;
        return {
          id:item.id, phase:item.stage,
          label:[home + ' ' + score + ' ' + away, matchStageLabel(item.stage), formatMatchDate(item.match_date)].join(' · '),
          search:searchText([home, away, item.home_team_name, item.away_team_name].join(' ')),
        };
      });
      const available = new Set(matches.map((item) => item.phase).filter(Boolean));
      const ordered = [...Object.keys(stages).filter((phase) => available.delete(phase)), ...available];
      stage.replaceChildren(new Option('Todas as fases', ''),
        ...ordered.map((phase) => new Option(matchStageLabel(phase), phase)));
      stage.disabled = stage.options.length === 1;
      updateChoices(preferred);
    } catch {
      if (!controller.signal.aborted) count.textContent = 'Não foi possível consultar as partidas.';
    }
  }

  function updateChoices(preferred = choice.value) {
    const terms = searchText(search.value).split(/\s+/);
    const filtered = matches.filter((item) => (!stage.value || item.phase === stage.value) &&
      terms.every((term) => item.search.includes(term)));
    choice.replaceChildren(...filtered.map((item) => new Option(item.label, item.id)));
    if (filtered.some((item) => item.id === preferred)) choice.value = preferred;
    choice.disabled = filtered.length === 0;
    submit.disabled = !choice.value || choice.value === match.id;
    count.textContent = filtered.length ? filtered.length + (filtered.length === 1 ? ' partida' : ' partidas') :
      'Nenhuma partida encontrada.';
  }

  competition.addEventListener('change', () => {updateSeasons(); updateMatches();});
  season.addEventListener('change', () => updateMatches());
  search.addEventListener('input', () => updateChoices());
  stage.addEventListener('change', () => updateChoices());
  choice.addEventListener('change', () => {submit.disabled = choice.value === match.id;});
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    const current = new URL(location.href);
    const next = new URL(current.pathname, current);
    next.searchParams.set('match', choice.value);
    const page = current.searchParams.get('pagina');
    if (page) next.searchParams.set('pagina', page);
    location.assign(next);
  });
  updateSeasons(match.season_id);
  await updateMatches(match.id);
  document.getElementById('match-picker').hidden = false;
}

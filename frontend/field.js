const svgNS = 'http://www.w3.org/2000/svg';

export function html(tag, content = '') {
  const element = document.createElement(tag);
  element.textContent = content;
  return element;
}

export function graphic(tag, attrs) {
  const element = document.createElementNS(svgNS, tag);
  for (const [key, value] of Object.entries(attrs)) element.setAttribute(key, value);
  return element;
}

export function graphicControl(mark, label) {
  mark.setAttribute('role', 'button');
  mark.setAttribute('tabindex', '0');
  mark.setAttribute('aria-label', label);
  mark.append(graphic('title', {}));
  mark.lastChild.textContent = label;
  mark.addEventListener('keydown', (event) => {
    if (!['Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    mark.dispatchEvent(new Event('click'));
  });
}

export function pitch() {
  const svg = graphic('svg', {viewBox: '0 0 120 80', role: 'group', 'aria-label': 'Campo de jogo'});
  svg.append(graphic('rect', {width: 120, height: 80, fill: '#e3ede1'}),
    graphic('path', {d: 'M1 1H119V79H1Z M60 1V79 M1 18H18V62H1 M119 18H102V62H119 M1 30H7V50H1 M119 30H113V50H119',
      stroke: '#748c7b', fill: 'none', 'stroke-width': .45}),
    graphic('circle', {cx:60,cy:40,r:9,stroke:'#748c7b',fill:'none','stroke-width':.45}));
  return svg;
}

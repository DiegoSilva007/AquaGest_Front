import {
  SESSION_KEY, DEFAULT_ALERT_THRESHOLD, number, liters, monthLabel, previousMonth, rowsFor, alertsFor, csvFor, variation,
} from './domain.js';
import { api, ApiError, subscribeToApiLoading } from './api.js';
import { cloneTemplate, createIcon, focusError, setIcon } from './ui.js';


let root = document.querySelector('#app') || document.querySelector('#app-root') || document.createElement('div');
subscribeToApiLoading(isLoading => {
  const indicator = document.querySelector('#api-loading');
  if (indicator) indicator.hidden = !isLoading;
});
const $ = (selector, scope = root) => scope.querySelector(selector);
const $$ = (selector, scope = root) => [...scope.querySelectorAll(selector)];
const svgNamespace = 'http://www.w3.org/2000/svg';
const THEME_STORAGE_KEY = 'aquagest-theme';
const headings = {
  overview: 'Visão geral',
  buildings: 'Seus prédios',
  consumption: 'Consumo de água',
  alerts: 'Central de alertas',
  reports: 'Relatórios',
  settings: 'Configurações',
};
const descriptions = {
  overview: 'Um olhar completo sobre a água da sua instituição.',
  buildings: 'Cada espaço acompanhado. Cada gota contabilizada.',
  consumption: 'Registre, acompanhe e compare o consumo mensal.',
  alerts: 'Identifique mudanças e acompanhe o que precisa de atenção.',
  reports: 'Transforme seus registros em decisões mais conscientes.',
  settings: 'Deixe a plataforma com a cara da sua instituição.',
};

function readSession() {
  try {
    const session = JSON.parse(sessionStorage.getItem(SESSION_KEY));
    return session?.token ? session : null;
  } catch {
    return null;
  }
}

function emptyData() {
  return {
    company: null,
    settings: { institution: '', name: '', email: '', threshold: DEFAULT_ALERT_THRESHOLD },
    buildings: [],
    records: [],
    reviewed: [],
  };
}

function mapAccountData(account, previous = emptyData()) {
  const { company, buildings, records } = account;
  return {
    company,
    settings: {
      institution: company.nm_empresa,
      name: company.nm_empresa,
      email: company.email || '',
      threshold: previous.settings.threshold,
    },
    buildings: buildings.map(building => ({
      id: String(building.id_predio),
      name: building.nm_predio,
      type: building.tipo_predio,
      location: building.endereco,
      manager: building.responsavel,
      goal: building.meta_mensal,
    })),
    records: records.map(record => ({
      id: String(record.id_consumo),
      buildingId: String(record.id_predio),
      month: record.mes_referencia.slice(0, 7),
      value: Number(record.consumo_litro),
    })),
    reviewed: previous.reviewed,
  };
}

function routeFromHash() {
  const hash = location.hash.replace('#/', '');
  if (hash.startsWith('building/')) return hash;
  return headings[hash] ? hash : 'overview';
}

function readThemePreference() {
  try {
    return localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
  } catch (error) {
    console.warn('Não foi possível carregar a preferência de tema.', error);
    return 'light';
  }
}

const state = {
  data: emptyData(),
  session: readSession(),
  theme: readThemePreference(),
  route: routeFromHash(),
  month: new Date().toISOString().slice(0, 7),
  query: '',
  status: 'all',
  page: 1,
  dirty: false,
  mobile: false,
  editor: null,
  errors: {},
  confirm: null,
  pendingAction: null,
  confirmReturn: null,
  modalType: null,
  authMode: 'login',
  toast: '',
  settingsDraft: null,
};

function updateThemeControls() {
  const isDark = state.theme === 'dark';
  document.documentElement.dataset.theme = state.theme;
  document.querySelectorAll('.theme-toggle').forEach(button => {
    const label = `Ativar modo ${isDark ? 'claro' : 'escuro'}`;
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-pressed', String(isDark));
    button.title = label;
    const icon = button.querySelector('use');
    if (icon) setIcon(icon, isDark ? 'sun' : 'moon');
  });
  const themeColor = document.querySelector('meta[name="theme-color"]');
  if (themeColor) themeColor.content = isDark ? '#0d1a1f' : '#087f8c';
}

function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  updateThemeControls();
  try {
    localStorage.setItem(THEME_STORAGE_KEY, state.theme);
  } catch (error) {
    console.warn('Não foi possível salvar a preferência de tema.', error);
  }
}

let toastTimer;
let focusBeforeModal = null;

function setText(selector, value, scope = root) {
  const node = typeof selector === 'string' ? $(selector, scope) : selector;
  if (node) node.textContent = value == null ? '' : String(value);
}

function setHidden(selector, hidden, scope = root) {
  const node = typeof selector === 'string' ? $(selector, scope) : selector;
  if (node) node.hidden = hidden;
}

function setValue(selector, value, scope = root) {
  const node = typeof selector === 'string' ? $(selector, scope) : selector;
  if (node && node.value !== String(value ?? '')) node.value = String(value ?? '');
}

function setAttribute(selector, name, value, scope = root) {
  const node = typeof selector === 'string' ? $(selector, scope) : selector;
  if (node) node.setAttribute(name, String(value));
}

function formatEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value || '');
}

function isValidMonth(value) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value || '');
}

function visibleSection() {
  return state.route.startsWith('building/') ? 'building' : state.route;
}

function notify(message) {
  state.toast = message;
  setText('[data-bind="toast"]', message);
  setHidden('#toast-region', false);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    state.toast = '';
    setHidden('#toast-region', true);
  }, 4500);
}

function commit(next, message = '') {
  state.data = next;
  if (message) notify(message);
  render();
  return true;
}

function guarded(action) {
  if (state.dirty) {
    state.pendingAction = action;
    showConfirmation({
      title: 'Descartar alterações?',
      text: 'Você tem alterações não salvas. Ao sair, elas serão descartadas.',
      label: 'Descartar alterações',
      kind: 'discard',
    });
  } else action();
}

function go(target) {
  guarded(() => {
    state.route = target;
    state.mobile = false;
    state.query = '';
    state.page = 1;
    state.status = 'all';
    location.hash = `/${target}`;
    closeModalDom();
    render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
}

function createSvgElement(tag, attributes = {}) {
  const node = document.createElementNS(svgNamespace, tag);
  Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, String(value)));
  return node;
}

function textElement(x, y, text, attributes = {}) {
  const node = createSvgElement('text', { x, y, ...attributes });
  node.textContent = text;
  return node;
}

function chartViewBox(container, width, height) {
  const bounds = container.getBoundingClientRect();
  const style = getComputedStyle(container);
  const contentWidth = bounds.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  const contentHeight = bounds.height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  const viewBoxWidth = contentHeight > 0 ? contentWidth / contentHeight * height : width;
  return { viewBoxWidth, scaleX: viewBoxWidth / width, contentWidth };
}

function drawTrendChart(container, data, buildingId = null, key = 'trend') {
  const months = [...new Set(data.records.map(record => record.month))].sort().slice(-6);
  const points = months.map(month => ({
    month: monthLabel(month, true),
    fullMonth: monthLabel(month),
    value: data.records
      .filter(record => record.month === month && (!buildingId || record.buildingId === buildingId))
      .reduce((sum, record) => sum + record.value, 0),
  }));
  container.replaceChildren();
  if (!points.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-chart';
    empty.textContent = 'Registre um consumo para visualizar a evolução.';
    container.append(empty);
    return;
  }

  const max = Math.max(...points.map(point => point.value), 1);
  const width = 620;
  const height = 190;
  const { viewBoxWidth, scaleX } = chartViewBox(container, width, height);
  const coords = points.map((point, index) => ({
    x: (42 + (points.length === 1 ? 0 : index * (width - 72) / (points.length - 1))) * scaleX,
    y: 145 - point.value / max * 112,
    ...point,
  }));
  const svg = createSvgElement('svg', { viewBox: `0 0 ${viewBoxWidth} ${height}` });
  const defs = createSvgElement('defs');
  const gradient = createSvgElement('linearGradient', { id: `trend-fill-${key}`, x1: 0, y1: 0, x2: 0, y2: 1 });
  gradient.append(
    createSvgElement('stop', { offset: '0%', 'stop-color': '#19a9ae', 'stop-opacity': '.22' }),
    createSvgElement('stop', { offset: '100%', 'stop-color': '#19a9ae', 'stop-opacity': 0 }),
  );
  defs.append(gradient);
  svg.append(defs);

  for (let index = 0; index < 4; index += 1) {
    const y = 28 + index * 39;
    svg.append(
      createSvgElement('line', { x1: 38 * scaleX, y1: y, x2: 600 * scaleX, y2: y, stroke: '#e7edef', 'stroke-dasharray': '4 5' }),
      textElement(34 * scaleX, y + 4, `${number(max * (3 - index) / 3 / 1000)} mil`, { 'text-anchor': 'end', fill: '#6c7f86', 'font-size': 10 }),
    );
  }

  const linePoints = coords.map(point => `${point.x},${point.y}`).join(' ');
  const areaPoints = `${coords[0].x},145 ${linePoints} ${coords[coords.length - 1].x},145`;
  svg.append(
    createSvgElement('polygon', { points: areaPoints, fill: `url(#trend-fill-${key})` }),
    createSvgElement('polyline', { points: linePoints, fill: 'none', stroke: '#078d98', 'stroke-width': 3, 'vector-effect': 'non-scaling-stroke' }),
  );

  coords.forEach((point, index) => {
    const label = textElement(point.x, 174, point.month, { 'text-anchor': 'middle', fill: '#6c7f86', 'font-size': 11 });
    const previous = coords[index - 1];
    const change = previous?.value ? variation(point.value, previous.value) : null;
    const detail = change === null
      ? 'Sem comparação com o mês anterior'
      : `${change > 0 ? '+' : ''}${number(change)}% em relação ao mês anterior`;
    const dot = createSvgElement('circle', {
      cx: point.x,
      cy: point.y,
      r: 3,
      fill: '#fff',
      stroke: '#078d98',
      'stroke-width': 2,
      'data-chart-tooltip': '',
      'data-tooltip-title': point.fullMonth,
      'data-tooltip-value': liters(point.value),
      'data-tooltip-detail': detail,
      tabindex: 0,
      role: 'img',
      'aria-label': `${point.fullMonth}: ${liters(point.value)}. ${detail}.`,
    });
    svg.append(label, dot);
  });

  container.setAttribute('role', 'img');
  container.setAttribute('aria-label', `Evolução do consumo em litros: ${points.map(point => `${point.month}: ${number(point.value)}`).join('; ')}`);
  container.append(svg);
}

function drawComparisonChart(container, rows) {
  const valid = rows.filter(row => row.current !== null);
  container.replaceChildren();
  if (!valid.length) {
    showEmptyNode(container, 'Sem dados para comparar', 'Registre consumos para visualizar a distribuição entre prédios.');
    return;
  }

  const max = Math.max(...valid.map(row => row.current), 1);
  const total = valid.reduce((sum, row) => sum + row.current, 0);
  const width = 640;
  const height = 220;
  const { viewBoxWidth, scaleX, contentWidth } = chartViewBox(container, width, height);
  const slot = (width - 80) / valid.length;
  const svg = createSvgElement('svg', { viewBox: `0 0 ${viewBoxWidth} ${height}` });
  for (let index = 0; index < 4; index += 1) {
    const y = 26 + index * 48;
    svg.append(
      createSvgElement('line', { x1: 42 * scaleX, y1: y, x2: 620 * scaleX, y2: y, stroke: '#e7edef', 'stroke-dasharray': '4 5' }),
      textElement(36 * scaleX, y + 4, `${number(max * (3 - index) / 3 / 1000)} mil`, { 'text-anchor': 'end', fill: '#6c7f86', 'font-size': 10 }),
    );
  }

  const colors = ['#087f8c', '#41a9b1', '#77c6cb', '#acdce0'];
  const barWidth = Math.min(slot * .8, 72 * width / contentWidth);
  valid.forEach((row, index) => {
    const barHeight = row.current / max * 145;
    const centerX = 56 + (index + .5) * slot;
    const x = (centerX - barWidth / 2) * scaleX;
    const y = 170 - barHeight;
    const bar = createSvgElement('rect', {
      x,
      y,
      width: barWidth * scaleX,
      height: barHeight,
      rx: 7,
      fill: colors[index % colors.length],
      'data-chart-tooltip': '',
      'data-tooltip-title': row.name,
      'data-tooltip-value': liters(row.current),
      'data-tooltip-detail': total ? `${number(row.current / total * 100)}% do consumo total` : 'Sem consumo registrado',
      tabindex: 0,
      role: 'img',
      'aria-label': `${row.name}: ${liters(row.current)}${total ? `, ${number(row.current / total * 100)}% do consumo total` : ''}`,
    });
    svg.append(bar, textElement(centerX * scaleX, 191, row.name.slice(0, 14), {
      'text-anchor': 'middle', fill: '#526a74', 'font-size': 10,
    }));
  });

  container.setAttribute('role', 'img');
  container.setAttribute('aria-label', `Consumo por prédio: ${valid.map(row => `${row.name}: ${liters(row.current)}`).join('; ')}`);
  container.append(svg);
}

function showChartTooltip(bar, x, y) {
  const tooltip = $('#chart-tooltip');
  setText('[data-bind="chart-tooltip-title"]', bar.dataset.tooltipTitle);
  setText('[data-bind="chart-tooltip-value"]', bar.dataset.tooltipValue);
  setText('[data-bind="chart-tooltip-detail"]', bar.dataset.tooltipDetail);
  tooltip.hidden = false;
  const bounds = tooltip.getBoundingClientRect();
  tooltip.style.left = `${Math.max(8, Math.min(x + 14, innerWidth - bounds.width - 8))}px`;
  tooltip.style.top = `${Math.max(8, Math.min(y + 14, innerHeight - bounds.height - 8))}px`;
}

function hideChartTooltip() {
  $('#chart-tooltip').hidden = true;
}

function setChange(node, value) {
  const className = value == null ? 'neutral' : value > 0 ? 'up' : 'down';
  const icon = value == null || value === 0 ? 'minus' : value > 0 ? 'upRight' : 'downRight';
  const badge = document.createElement('span');
  badge.className = `change ${className}`;
  badge.append(
    createIcon(icon, 14),
    document.createTextNode(value == null ? 'Sem comparação' : `${value > 0 ? '+' : ''}${number(value)}%`),
  );
  if (node.tagName === 'TD') node.replaceChildren(badge);
  else {
    node.className = badge.className;
    node.replaceChildren(...badge.childNodes);
  }
}

function setBadge(node, label, variant = 'neutral', iconName = '') {
  node.className = `badge ${variant}`;
  node.replaceChildren();
  if (iconName) node.append(createIcon(iconName, 12));
  node.append(document.createTextNode(label));
}

function renderPager(name, total) {
  const container = $(`[data-pager="${name}"]`);
  const pages = Math.max(1, Math.ceil(total / 6));
  state.page = Math.min(Math.max(state.page, 1), pages);
  container.replaceChildren(cloneTemplate('pager-template'));
  setText('[data-cell="range"]', total ? `${(state.page - 1) * 6 + 1}–${Math.min(state.page * 6, total)} de ${total}` : '0 resultados', container);
  setText('[data-cell="page-label"]', `Página ${state.page} de ${pages}`, container);
  const previous = $('[data-direction="-1"]', container);
  const next = $('[data-direction="1"]', container);
  previous.disabled = state.page <= 1;
  next.disabled = state.page >= pages;
}

function showEmptyNode(container, title, text, action = false) {
  container.replaceChildren(cloneTemplate('empty-template'));
  setText('[data-cell="title"]', title, container);
  setText('[data-cell="text"]', text, container);
  const actionButton = $('button[data-action="new-building"]', container);
  actionButton.hidden = !action;
}

function renderEmpty(name, title, text, action = false) {
  const container = $(`[data-empty="${name}"]`);
  showEmptyNode(container, title, text, action);
  container.hidden = false;
}

function renderTable(name, rows) {
  const container = $(`[data-list="${name}"]`);
  const emptyName = name === 'overview-rows' ? 'overview'
    : name === 'consumption-rows' ? 'consumption' : 'reports';
  state.page = Math.min(state.page, Math.max(1, Math.ceil(rows.length / 6)));
  const visibleRows = rows.slice((state.page - 1) * 6, state.page * 6);
  container.replaceChildren();

  visibleRows.forEach(row => {
    const item = cloneTemplate('building-row-template').firstElementChild;
    $('[data-cell="name"]', item).textContent = row.name;
    $('[data-cell="location"]', item).textContent = row.location;
    $('[data-cell="previous"]', item).textContent = row.previous == null ? 'Sem registro' : liters(row.previous);
    $('[data-cell="current"]', item).textContent = row.current == null ? 'Sem registro' : liters(row.current);
    setChange($('[data-cell="change"]', item), row.change);

    const status = $('[data-cell="status"]', item);
    if (row.current == null) setBadge(status, 'Pendente');
    else if (row.change > state.data.settings.threshold) setBadge(status, 'Atenção', 'warning', 'alert');
    else setBadge(status, 'Em dia', 'success', 'check');

    item.querySelectorAll('[data-action="navigate"]').forEach(button => {
      button.dataset.route = `building/${row.id}`;
      if (button.classList.contains('icon-btn')) button.setAttribute('aria-label', `Ver ${row.name}`);
    });
    container.append(item);
  });

  const emptyContainer = $(`[data-empty="${emptyName}"]`);
  if (!rows.length) {
    renderEmpty(emptyName, state.query ? 'Nenhum prédio encontrado' : 'Nenhum prédio cadastrado',
      state.query ? 'Tente buscar por outro nome ou localização.' : 'Cadastre seu primeiro prédio para começar.',
      !state.query);
  } else emptyContainer.hidden = true;
  renderPager(emptyName, rows.length);
}

function renderBuildingCards(rows) {
  const container = $('[data-list="building-cards"]');
  container.replaceChildren();
  state.page = Math.min(state.page, Math.max(1, Math.ceil(rows.length / 6)));
  rows.slice((state.page - 1) * 6, state.page * 6).forEach(building => {
    const card = cloneTemplate('building-card-template').firstElementChild;
    setText('[data-cell="type"]', building.type, card);
    const nameButton = $('[data-cell="name"]', card);
    nameButton.textContent = building.name;
    $('[data-cell="location"]', card).textContent = building.location;
    $('[data-cell="month"]', card).textContent = `Consumo em ${monthLabel(state.month, true)}`;
    $('[data-cell="current"]', card).textContent = building.current == null ? 'Sem registro' : liters(building.current);
    setChange($('[data-cell="change"]', card), building.change);
    $('[data-cell="goal"]', card).textContent = liters(building.goal);

    card.querySelectorAll('[data-action="navigate"]').forEach(button => {
      button.dataset.route = `building/${building.id}`;
    });
    const edit = $('[data-action="edit-building"]', card);
    edit.dataset.id = building.id;
    edit.setAttribute('aria-label', `Editar ${building.name}`);
    const remove = $('[data-action="delete-building"]', card);
    remove.dataset.id = building.id;
    remove.setAttribute('aria-label', `Excluir ${building.name}`);
    container.append(card);
  });

  $('[data-bind="building-result-count"]').textContent = `${rows.length} prédios cadastrados`;
  if (!rows.length) renderEmpty('buildings', 'Nenhum prédio encontrado', 'Cadastre um prédio ou ajuste a busca.', true);
  else $('[data-empty="buildings"]').hidden = true;
  renderPager('buildings', rows.length);
}

function renderAlerts(alerts, unread) {
  setText('[data-bind="unread-count"]', unread.length);
  setText('[data-bind="threshold"]', number(state.data.settings.threshold));
  $('[data-count="all"]').textContent = alerts.length;
  $('[data-count="pending"]').textContent = unread.length;
  $('[data-count="reviewed"]').textContent = alerts.length - unread.length;
  $$('.tabs button').forEach(button => {
    const selected = button.dataset.status === state.status;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  });

  const visible = alerts.filter(alert => state.status === 'all'
    || (state.status === 'reviewed' ? alert.reviewed : !alert.reviewed));
  const container = $('[data-list="alerts"]');
  container.replaceChildren();
  visible.slice((state.page - 1) * 6, state.page * 6).forEach(alert => {
    const card = cloneTemplate('alert-card-template').firstElementChild;
    card.classList.toggle('reviewed', alert.reviewed);
    setIcon($('[data-icon="alert"]', card), alert.reviewed ? 'checkCheck' : 'alert');
    setBadge($('[data-cell="status"]', card), alert.reviewed ? 'Analisado' : 'Aumento de consumo', alert.reviewed ? 'success' : 'warning');
    $('[data-cell="month"]', card).textContent = monthLabel(alert.month);
    $('[data-cell="building"]', card).textContent = alert.building.name;
    $('[data-cell="summary"]', card).textContent = `O consumo aumentou ${number(alert.change)}%: de ${liters(alert.previous)} para ${liters(alert.value)}.`;
    const review = $('[data-action="review-alert"]', card);
    review.className = `btn btn-${alert.reviewed ? 'secondary' : 'primary'}`;
    review.dataset.key = alert.key;
    review.replaceChildren(createIcon('check', 16), document.createTextNode(alert.reviewed ? 'Reabrir alerta' : 'Marcar como analisado'));
    const details = $('[data-action="navigate"]', card);
    details.dataset.route = `building/${alert.buildingId}`;
    container.append(card);
  });
  if (!visible.length) renderEmpty('alerts', 'Tudo tranquilo por aqui', 'Não há alertas para este filtro. Novos aumentos aparecerão automaticamente.');
  else $('[data-empty="alerts"]').hidden = true;
  renderPager('alerts', visible.length);
}

function renderHistory(building) {
  const records = state.data.records
    .filter(record => record.buildingId === building.id)
    .sort((a, b) => b.month.localeCompare(a.month));
  const container = $('[data-list="history"]');
  container.replaceChildren();
  state.page = Math.min(state.page, Math.max(1, Math.ceil(records.length / 6)));
  records.slice((state.page - 1) * 6, state.page * 6).forEach(record => {
    const row = cloneTemplate('history-row-template').firstElementChild;
    $('[data-cell="month"]', row).textContent = monthLabel(record.month);
    $('[data-cell="value"]', row).textContent = liters(record.value);
    const badge = $('[data-cell="goal-status"]', row);
    setBadge(badge, record.value <= building.goal ? 'Dentro da meta' : 'Acima da meta', record.value <= building.goal ? 'success' : 'warning');
    const edit = $('[data-action="edit-record"]', row);
    edit.dataset.id = record.id;
    container.append(row);
  });
  if (!records.length) renderEmpty('history', 'Nenhum registro por aqui', 'Adicione o primeiro registro para começar a acompanhar.');
  else $('[data-empty="history"]').hidden = true;
  renderPager('history', records.length);
  setText('[data-bind="building-manager"]', building.manager || 'Não informado');
  setText('[data-bind="building-goal"]', liters(building.goal));
  setText('[data-bind="building-record-count"]', `${records.length} meses`);
  drawTrendChart($('[data-chart="building"]'), state.data, building.id, 'building');
}

function updateMonthControls(months) {
  $$('[data-month-select]').forEach(select => {
    const current = select.value;
    select.replaceChildren(...months.map(month => new Option(monthLabel(month), month)));
    select.value = months.includes(current) ? current : state.month;
  });
}

function setSearchInputs() {
  $$('input[name="search"]').forEach(input => {
    if (input.value !== state.query) input.value = state.query;
    const clear = input.parentElement.querySelector('[data-action="clear-search"]');
    if (clear) clear.hidden = !state.query;
  });
}

function renderApp() {
  const data = state.data;
  const rows = rowsFor(data, state.month);
  const alerts = alertsFor(data);
  const unread = alerts.filter(alert => !alert.reviewed);
  const section = visibleSection();
  const dynamicSections = ['overview', 'buildings', 'consumption', 'alerts', 'reports'];
  if (dynamicSections.includes(section)) {
    const pageContent = document.querySelector('#page-content');
    if (pageContent && pageContent.dataset.view !== section) {
      pageContent.replaceChildren(cloneTemplate(`page-${section}-template`).firstElementChild);
      pageContent.dataset.view = section;
    }
  }
  const building = state.route.startsWith('building/')
    ? data.buildings.find(item => item.id === state.route.split('/')[1])
    : null;
  const activeSection = state.route.startsWith('building/') ? 'buildings' : state.route;
  const heading = headings[activeSection] || headings.overview;
  const months = [...new Set([state.month, ...data.records.map(record => record.month)])].sort().reverse();
  const total = rows.reduce((sum, row) => sum + (row.current ?? 0), 0);
  const matched = rows.filter(row => row.current !== null && row.previous !== null);
  const matchedCurrent = matched.reduce((sum, row) => sum + row.current, 0);
  const matchedPrevious = matched.reduce((sum, row) => sum + row.previous, 0);
  const delta = matched.length ? variation(matchedCurrent, matchedPrevious) : null;
  const goal = data.buildings.reduce((sum, item) => sum + item.goal, 0);
  const recorded = rows.filter(row => row.current !== null).length;
  const goalMet = rows.filter(row => row.current !== null && row.current <= row.goal).length;
  const filteredRows = rows.filter(row => `${row.name} ${row.location}`.toLocaleLowerCase('pt-BR')
    .includes(state.query.toLocaleLowerCase('pt-BR')));

  document.title = state.session ? `${heading} | AquaGest` : 'Entrar | AquaGest';
  setText('[data-bind="institution"]', data.settings.institution);
  setText('[data-bind="name"]', data.settings.name);
  setText('[data-bind="initials"]', data.settings.name.slice(0, 2).toUpperCase());
  setText('[data-bind="heading"]', heading);
  setHidden('#auth-page', Boolean(state.session));
  setHidden('#app-shell', !state.session);

  if (!state.session) {
    renderAuth();
    return;
  }

  $$('[data-view]').forEach(view => { view.hidden = view.dataset.view !== section; });
  $$('.sidebar nav .nav-item, .sidebar-bottom > .nav-item').forEach(button => {
    const active = button.dataset.route === activeSection;
    button.classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  const unreadBadge = $('[data-bind="unread"]');
  unreadBadge.textContent = unread.length ? String(unread.length) : '';
  unreadBadge.hidden = !unread.length;
  const notificationDot = $('[data-bind="notification-dot"]');
  notificationDot.hidden = !unread.length;
  $('[data-action="navigate"][data-route="alerts"].notification-button')
    ?.setAttribute('aria-label', `Ver alertas: ${unread.length} pendentes`);

  updateMonthControls(months);
  setSearchInputs();
  $$('[data-bind="month-label"]').forEach(node => { node.textContent = monthLabel(state.month); });
  $$('[data-bind="building-count"]').forEach(node => { node.textContent = String(data.buildings.length); });
  setText('[data-bind="recorded"]', recorded);

  if (section === 'overview') {
    setText('[data-bind="welcome-text"]', `Você está acompanhando ${data.buildings.length} prédios. Vamos cuidar de cada gota?`);
    setText('[data-metric="total"]', number(total));
    setChange($('[data-metric="delta"]'), delta);
    setText('[data-metric="matched"]', `${matched.length} prédios comparáveis`);
    setText('[data-metric="savings"]', number(Math.max(0, matchedPrevious - matchedCurrent)));
    setText('[data-metric="savings-caption"]', delta == null
      ? 'Adicione o mês anterior para comparar'
      : delta > 0 ? 'Houve aumento nos prédios comparáveis' : 'Em relação ao mês anterior');
    setText('[data-metric="buildings"]', String(data.buildings.length).padStart(2, '0'));
    setText('[data-metric="recorded"]', `${recorded} com registro neste mês`);
    setText('[data-metric="alerts"]', String(unread.length).padStart(2, '0'));
    setText('[data-bind="alerts-caption"]', unread.length ? 'Precisam da sua atenção' : 'Tudo acompanhado');
    setText('[data-metric="goal-met"]', goalMet);
    setText('[data-metric="building-count"]', data.buildings.length);
    setText('[data-metric="goal"]', liters(goal));
    $('.goal-ring').style.setProperty('--progress', `${data.buildings.length ? goalMet / data.buildings.length * 100 : 0}%`);
    renderTable('overview-rows', rows);
    drawTrendChart($('[data-chart="trend"]'), data, null, 'overview');
    const first = unread[0];
    setHidden('[data-bind-section="first-alert"]', !first);
    if (first) {
      setText('[data-bind="first-alert-title"]', `${first.building.name} precisa de um olhar mais atento`);
      setText('[data-bind="first-alert-text"]', `O consumo aumentou ${number(first.change)}% em ${monthLabel(first.month)}. Confira o que mudou.`);
    }
  }

  if (section === 'buildings') renderBuildingCards(filteredRows);

  if (section === 'consumption') renderTable('consumption-rows', filteredRows);

  if (section === 'alerts') renderAlerts(alerts, unread);

  if (section === 'reports') {
    setText('[data-bind="report-total"]', liters(total));
    setChange($('[data-bind="report-delta"]'), delta);
    setText('[data-bind="matched"]', matched.length);
    renderTable('report-rows', filteredRows);
    drawComparisonChart($('[data-chart="comparison"]'), filteredRows);
  }

  if (section === 'settings') renderSettings();

  if (section === 'building' && building) {
    setText('[data-bind="building-name"]', building.name);
    setText('[data-bind="building-location"]', building.location);
    setText('[data-bind="building-type"]', building.type);
    renderHistory(building);
  }
}

function renderSettings() {
  const settings = state.settingsDraft || state.data.settings;
  setValue('#settings-institution', settings.institution);
  setValue('#settings-email', settings.email);
  setValue('#settings-threshold', settings.threshold);
}

function renderAuth() {
  const modes = {
    login: {
      title: 'Cada gota conta.\nCada decisão também.',
      intro: 'Acompanhe o consumo, encontre oportunidades e cuide do que realmente importa.',
      card: 'Bem-vindo à AquaGest',
      cardIntro: 'Entre para acompanhar sua instituição.',
    },
    register: {
      title: 'Um novo começo.\nMenos desperdício.',
      intro: 'Cadastre sua instituição e veja a água de um jeito diferente.',
      card: 'Crie sua conta',
      cardIntro: 'Preencha os dados para começar a explorar.',
    },
  };
  const mode = modes[state.authMode] ? state.authMode : 'login';
  const formId = `#auth-${mode}-form`;
  $('#auth-title').textContent = modes[mode].title;
  setText('#auth-intro', modes[mode].intro);
  setText('#auth-card-title', modes[mode].card);
  setText('#auth-card-intro', modes[mode].cardIntro);
  ['login', 'register'].forEach(name => setHidden(`#auth-${name}-form`, name !== mode));
  setHidden('#auth-login-options', mode !== 'login');
}

function render() {
  renderApp();
  updateThemeControls();
  if (state.toast) {
    setText('[data-bind="toast"]', state.toast);
    setHidden('#toast-region', false);
  } else setHidden('#toast-region', true);
}

function setFieldErrors(form, errors) {
  $$('[data-error]', form).forEach(error => {
    const name = error.dataset.error;
    error.textContent = errors[name] || '';
    error.hidden = !errors[name];
    const field = form.elements.namedItem(name);
    if (field && 'setAttribute' in field) {
      if (errors[name]) field.setAttribute('aria-invalid', 'true');
      else field.removeAttribute('aria-invalid');
      if (errors[name] && error.id) field.setAttribute('aria-describedby', error.id);
    }
  });
}

function validateAuth(form, mode) {
  const values = Object.fromEntries(new FormData(form));
  const errors = {};
  if (!formatEmail(values.email)) errors.email = 'Informe um e-mail válido, como voce@exemplo.com.';
  if (!values.password) errors.password = 'Informe sua senha.';
  if (mode === 'register') {
    if (!values.institution.trim()) errors.institution = 'Informe o nome da instituição.';
    const cnpj = (values.cnpj || '').trim().replace(/[./-]/g, '');
    if (!/^[A-Z0-9]{12}\d{2}$/i.test(cnpj)) errors.cnpj = 'Informe um CNPJ com 14 caracteres.';
    if (values.password.length < 12) errors.password = 'A senha deve ter pelo menos 12 caracteres.';
    if (new TextEncoder().encode(values.password).length > 72) errors.password = 'A senha deve ter no máximo 72 bytes.';
    if (values.password !== values.confirm) errors.confirm = 'As senhas precisam ser iguais.';
  }
  setFieldErrors(form, errors);
  if (Object.keys(errors).length) focusError(form, errors);
  return { values, errors };
}

function validateBuildingForm(form) {
  const values = Object.fromEntries(new FormData(form));
  const errors = {};
  if (!values.name.trim()) errors.name = 'Informe o nome do prédio.';
  if (!values.manager.trim()) errors.manager = 'Informe o responsável pelo prédio.';
  if (!values.location.trim()) errors.location = 'Informe a localização.';
  if (values.goal === '' || !Number.isFinite(Number(values.goal)) || Number(values.goal) < 0 || Number(values.goal) > 1e12) {
    errors.goal = 'Informe uma meta entre 0 e 1 trilhão de litros.';
  }
  setFieldErrors(form, errors);
  if (Object.keys(errors).length) focusError(form, errors);
  return { values, errors };
}

function validateRecordForm(form) {
  const values = Object.fromEntries(new FormData(form));
  const errors = {};
  if (!values.buildingId) errors.buildingId = 'Cadastre ou selecione um prédio.';
  if (!isValidMonth(values.month)) errors.month = 'Selecione um mês válido.';
  const decimalPlaces = (values.value.split('.')[1] || '').length;
  if (values.value === '' || !Number.isFinite(Number(values.value)) || Number(values.value) < 0
    || Number(values.value) > 9999999999.99 || decimalPlaces > 2) {
    errors.value = 'Informe um consumo entre 0 e 9.999.999.999,99 litros, com até duas casas decimais.';
  }
  setFieldErrors(form, errors);
  if (Object.keys(errors).length) focusError(form, errors);
  return { values, errors };
}

function validateSettingsForm(form) {
  const values = Object.fromEntries(new FormData(form));
  const errors = {};
  if (!values.institution.trim()) errors.institution = 'Informe o nome da instituição.';
  if (!formatEmail(values.email)) errors.email = 'Informe um e-mail válido.';
  if (values.threshold === '' || !Number.isFinite(Number(values.threshold)) || Number(values.threshold) < 0 || Number(values.threshold) > 1000) {
    errors.threshold = 'Use um percentual entre 0 e 1000.';
  }
  setFieldErrors(form, errors);
  if (Object.keys(errors).length) focusError(form, errors);
  return { values, errors };
}

function showModal(title, description, type) {
  if (!state.modalType) focusBeforeModal = document.activeElement;
  state.modalType = type;
  $('#modal-root').hidden = false;
  setText('#modal-title', title);
  setText('#modal-description', description);
  setHidden('#editor-content', type !== 'editor');
  setHidden('#confirm-content', type !== 'confirm');
  setHidden('#mobile-content', type !== 'mobile');
  const dialog = $('.modal', $('#modal-root'));
  dialog.classList.toggle('confirm', type === 'confirm');
  const target = type === 'confirm'
    ? $('.form-actions .btn-secondary', dialog)
    : type === 'editor'
      ? $('#editor-content input, #editor-content select', dialog)
      : $('[data-route="overview"]', dialog);
  requestAnimationFrame(() => target?.focus());
}

function closeModalDom() {
  $('#modal-root').hidden = true;
  setHidden('#editor-content', true);
  setHidden('#confirm-content', true);
  setHidden('#mobile-content', true);
  state.modalType = null;
  state.confirmReturn = null;
  state.confirm = null;
  state.mobile = false;
  const focus = focusBeforeModal;
  focusBeforeModal = null;
  if (focus?.isConnected) requestAnimationFrame(() => focus.focus());
}

function showConfirmation(confirm) {
  if (!state.modalType) focusBeforeModal = document.activeElement;
  state.confirmReturn = state.modalType === 'editor' ? 'editor' : null;
  state.confirm = confirm;
  if (state.confirmReturn === 'editor') setHidden('#editor-content', true);
  setHidden('#mobile-content', true);
  setHidden('#confirm-content', false);
  state.modalType = 'confirm';
  $('#modal-root').hidden = false;
  setText('#modal-title', confirm.title);
  setText('#modal-description', confirm.text);
  const action = $('[data-action="confirm-action"]', $('#confirm-content'));
  action.textContent = confirm.label;
  requestAnimationFrame(() => $('[data-action="cancel-confirm"]', $('#confirm-content')).focus());
}

function cancelConfirmation() {
  state.confirm = null;
  state.pendingAction = null;
  setHidden('#confirm-content', true);
  if (state.confirmReturn === 'editor') {
    state.modalType = 'editor';
    setHidden('#editor-content', false);
    $('.modal', $('#modal-root')).classList.remove('confirm');
    state.confirmReturn = null;
    const target = $('#editor-content input, #editor-content select');
    requestAnimationFrame(() => target?.focus());
  } else closeModalDom();
}

function openEditor(editor) {
  guarded(() => {
    state.dirty = false;
    state.errors = {};
    state.editor = editor;
    const building = editor.type === 'building';
    const title = building ? editor.value ? 'Editar prédio' : 'Cadastrar prédio' : 'Registrar consumo';
    const description = building
      ? 'Organize os espaços da sua instituição.'
      : 'Um registro por prédio e mês. Todos os valores em litros.';
    const content = $('#editor-content');
    content.replaceChildren(cloneTemplate(building ? 'building-form-template' : 'record-form-template'));
    showModal(title, description, 'editor');

    if (building) fillBuildingForm(editor.value);
    else fillRecordForm(editor.value, editor.buildingId);
  });
}

function fillBuildingForm(building) {
  const form = $('#editor-form', $('#editor-content'));
  const values = building || { type: 'Escola', goal: '' };
  setValue('[name="name"]', values.name, form);
  setValue('[name="type"]', values.type || 'Escola', form);
  setValue('[name="location"]', values.location, form);
  setValue('[name="manager"]', values.manager, form);
  setValue('[name="goal"]', values.goal, form);
}

function fillRecordForm(record, buildingId) {
  const form = $('#editor-form', $('#editor-content'));
  const select = $('[name="buildingId"]', form);
  state.data.buildings.forEach(building => select.add(new Option(building.name, building.id)));
  setValue(select, record?.buildingId || buildingId || state.data.buildings[0]?.id || '');
  setValue('[name="month"]', record?.month || state.month, form);
  setValue('[name="value"]', record?.value ?? '', form);
  updateRecordPreview(form);
  $('[data-action="confirm-action"]', $('#confirm-content')).disabled = !state.data.buildings.length;
  $('[type="submit"]', form).disabled = !state.data.buildings.length;
}

function updateRecordPreview(form) {
  const buildingId = $('[name="buildingId"]', form).value;
  const month = $('[name="month"]', form).value;
  const previous = state.data.records.find(record =>
    record.buildingId === buildingId && record.month === previousMonth(month));
  const existing = state.data.records.find(record =>
    record.buildingId === buildingId && record.month === month);
  setText('[data-cell="previous"]', previous ? liters(previous.value) : 'Sem registro anterior', form);
  const notice = $('[data-cell="existing-notice"]', form);
  notice.hidden = !existing;
  if (existing) setText('[data-cell="existing-value"]', liters(existing.value), form);
  setText('[data-bind="save-label"]', existing ? 'Atualizar consumo' : 'Salvar consumo', form);
}

function closeEditor() {
  guarded(() => {
    state.editor = null;
    state.dirty = false;
    closeModalDom();
    render();
  });
}

function openMobileMenu() {
  state.mobile = true;
  const active = visibleSection() === 'building' ? 'buildings' : visibleSection();
  $$('[data-route]', $('#mobile-content')).forEach(button => {
    const selected = button.dataset.route === active;
    button.classList.toggle('active', selected);
    if (selected) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  showModal('Navegação', state.data.settings.institution, 'mobile');
}

function exportCSV() {
  const rows = rowsFor(state.data, state.month).filter(row =>
    `${row.name} ${row.location}`.toLocaleLowerCase('pt-BR').includes(state.query.toLocaleLowerCase('pt-BR')));
  const blob = new Blob([csvFor(rows, state.month)], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `aquagest-consumo-${state.month}.csv`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  notify('Relatório CSV baixado.');
}

function endSession() {
  let storageError = null;
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch (error) {
    storageError = error;
    console.error('Não foi possível remover a sessão armazenada.', error);
  }
  state.session = null;
  state.data = emptyData();
  state.route = 'overview';
  state.dirty = false;
  state.settingsDraft = null;
  location.hash = '';
  closeModalDom();
  render();
  return storageError;
}

function confirmDeleteAccount() {
  showConfirmation({
    title: 'Apagar esta conta?',
    text: 'Esta ação é permanente. A conta da instituição será removida e não será possível recuperá-la.',
    label: 'Apagar conta',
    action: async () => {
      const companyId = state.data.company?.id_empresa;
      if (!state.session?.token || !Number.isSafeInteger(companyId) || companyId <= 0) {
        notify('Não foi possível identificar a conta para apagá-la.');
        return;
      }

      try {
        await api.deleteCompany(state.session.token, companyId);
      } catch (error) {
        notify(error.message);
        return;
      }

      const storageError = endSession();
      notify(storageError
        ? 'Conta apagada, mas não foi possível limpar a sessão desta aba. Feche a aba para encerrar o acesso.'
        : 'Conta apagada.');
    },
  });
}

function confirmDeleteBuilding(building) {
  showConfirmation({
    title: `Excluir ${building.name}?`,
    text: 'O prédio e todos os seus registros de consumo serão excluídos da sua conta.',
    label: 'Excluir prédio',
    action: async () => {
      try {
        await api.deleteBuilding(state.session.token, Number(building.id));
        await refreshAccountData();
        notify('Prédio excluído.');
        state.route = 'buildings';
        location.hash = '/buildings';
        render();
      } catch (error) {
        notify(error.message);
      }
    },
  });
}

async function establishSession(token) {
  const account = await api.loadAccount(token);
  state.data = mapAccountData(account, state.data);
  const latestMonth = [...state.data.records].sort((a, b) => b.month.localeCompare(a.month))[0]?.month;
  if (latestMonth) state.month = latestMonth;
  state.session = { token };
  try {
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(state.session));
  } catch {
    notify('A sessão não poderá ser mantida se esta aba for fechada.');
  }
  state.route = 'overview';
  location.hash = '/overview';
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

async function refreshAccountData() {
  const account = await api.loadAccount(state.session.token);
  state.data = mapAccountData(account, state.data);
  render();
}

function resetFormErrors(form) {
  $$('.field-error[data-error]', form).forEach(error => {
    error.textContent = '';
    error.hidden = true;
  });
  $$('[aria-invalid]', form).forEach(control => control.removeAttribute('aria-invalid'));
}

async function submitAuth(form) {
  const { values, errors } = validateAuth(form, state.authMode);
  if (Object.keys(errors).length) return;
  try {
    if (state.authMode === 'register') {
      await api.register({
        nm_empresa: values.institution.trim(),
        cd_cnpj: values.cnpj.trim(),
        email: values.email.trim(),
        senha: values.password,
      });
    }
    const result = await api.login(values.email.trim(), values.password);
    await establishSession(result.access_token);
  } catch (error) {
    notify(error.message);
  }
}

async function submitBuilding(form) {
  const { values, errors } = validateBuildingForm(form);
  if (Object.keys(errors).length) return;
  const original = state.editor.value;
  const payload = {
    nm_predio: values.name.trim(),
    tipo_predio: values.type,
    endereco: values.location.trim(),
    responsavel: values.manager.trim(),
    meta_mensal: Number(values.goal),
  };
  try {
    if (original) {
      await api.updateBuilding(state.session.token, Number(original.id), payload);
    } else {
      await api.createBuilding(state.session.token, {
        ...payload,
        id_empresa: state.data.company.id_empresa,
      });
    }
    await refreshAccountData();
    notify('Prédio salvo.');
    state.editor = null;
    state.dirty = false;
    state.route = 'buildings';
    location.hash = '/buildings';
    closeModalDom();
    render();
  } catch (error) {
    notify(error.message);
  }
}

async function submitRecord(form) {
  const { values, errors } = validateRecordForm(form);
  if (Object.keys(errors).length) return;
  try {
    const existing = state.data.records.find(record =>
      record.buildingId === values.buildingId && record.month === values.month);
    const payload = {
      id_predio: Number(values.buildingId),
      mes_referencia: `${values.month}-01`,
      consumo_litro: Number(values.value),
    };
    if (existing) {
      await api.updateConsumption(state.session.token, Number(existing.id), payload);
    } else {
      await api.createConsumption(state.session.token, payload);
    }
    await refreshAccountData();
    state.editor = null;
    state.dirty = false;
    state.month = values.month;
    closeModalDom();
    render();
    notify('Consumo salvo. Gráficos e alertas atualizados.');
  } catch (error) {
    notify(error.message);
  }
}

async function submitSettings(form) {
  const { values, errors } = validateSettingsForm(form);
  if (Object.keys(errors).length) return;
  const institution = values.institution.trim();
  const email = values.email.trim();
  const threshold = Number(values.threshold);
  const changes = {};
  if (institution !== state.data.settings.institution) changes.nm_empresa = institution;
  if (email !== state.data.settings.email) changes.email = email;
  try {
    if (Object.keys(changes).length) {
      const company = await api.updateCompany(
        state.session.token,
        state.data.company.id_empresa,
        changes,
      );
      state.data = {
        ...state.data,
        company,
        settings: {
          ...state.data.settings,
          institution: company.nm_empresa,
          name: company.nm_empresa,
          email: company.email || '',
        },
      };
    }
    state.data = {
      ...state.data,
      settings: { ...state.data.settings, threshold },
    };
    state.dirty = false;
    state.settingsDraft = null;
    notify('Configurações salvas.');
    render();
  } catch (error) {
    notify(error.message);
  }
}

root.addEventListener('click', event => {
  const control = event.target.closest('[data-action]');
  if (!control) return;
  const { action } = control.dataset;

  if (action === 'toggle-theme') toggleTheme();
  if (action === 'navigate') go(control.dataset.route);
  if (action === 'new-building') openEditor({ type: 'building' });
  if (action === 'new-record') openEditor({
    type: 'record',
    value: control.dataset.building ? { buildingId: control.dataset.building, month: state.month } : null,
    buildingId: control.dataset.building,
  });
  if (action === 'edit-building') {
    const building = state.data.buildings.find(item => item.id === control.dataset.id);
    if (building) openEditor({ type: 'building', value: building });
  }
  if (action === 'edit-current-building') {
    const building = state.data.buildings.find(item => item.id === state.route.split('/')[1]);
    if (building) openEditor({ type: 'building', value: building });
  }
  if (action === 'edit-record') {
    const record = state.data.records.find(item => item.id === control.dataset.id);
    if (record) openEditor({ type: 'record', value: record });
  }
  if (action === 'delete-building') {
    const building = state.data.buildings.find(item => item.id === control.dataset.id);
    if (building) confirmDeleteBuilding(building);
  }
  if (action === 'delete-current-building') {
    const building = state.data.buildings.find(item => item.id === state.route.split('/')[1]);
    if (building) confirmDeleteBuilding(building);
  }
  if (action === 'new-record-current-building') {
    const buildingId = state.route.split('/')[1];
    openEditor({ type: 'record', value: { buildingId, month: state.month }, buildingId });
  }
  if (action === 'review-alert') {
    const alert = alertsFor(state.data).find(item => item.key === control.dataset.key);
    if (alert) {
      const reviewed = alert.reviewed
        ? state.data.reviewed.filter(key => key !== alert.key)
        : [...state.data.reviewed, alert.key];
      commit({ ...state.data, reviewed }, alert.reviewed ? 'Alerta reaberto.' : 'Alerta marcado como analisado.');
    }
  }
  if (action === 'alert-filter') {
    state.status = control.dataset.status;
    state.page = 1;
    render();
  }
  if (action === 'page') {
    state.page = Math.max(1, state.page + Number(control.dataset.direction));
    render();
  }
  if (action === 'mobile-menu') openMobileMenu();
  if (action === 'close-modal') {
    if (state.modalType === 'editor') closeEditor();
    else if (state.modalType === 'confirm') cancelConfirmation();
    else closeModalDom();
  }
  if (action === 'cancel-confirm') cancelConfirmation();
  if (action === 'confirm-action') {
    const confirm = state.confirm;
    const pending = state.pendingAction;
    state.pendingAction = null;
    state.confirm = null;
    closeModalDom();
    if (confirm?.kind === 'discard') {
      state.dirty = false;
      state.editor = null;
      state.settingsDraft = null;
      pending?.();
    } else confirm?.action?.();
    render();
  }
  if (action === 'logout') guarded(() => {
    const token = state.session?.token;
    if (token) {
      void api.logout(token).catch(error => {
        console.error('Não foi possível encerrar a sessão na API.', error);
      });
    }
    const storageError = endSession();
    if (storageError) notify('A sessão foi encerrada, mas não foi possível limpar os dados armazenados. Feche esta aba.');
  });
  if (action === 'delete-account') guarded(confirmDeleteAccount);
  if (action === 'auth-mode') {
    state.authMode = control.dataset.mode;
    ['login', 'register'].forEach(name => {
      const form = $(`#auth-${name}-form`);
      form.reset();
      resetFormErrors(form);
    });
    renderAuth();
    $(`#auth-${state.authMode}-form input`)?.focus();
  }
  if (action === 'auth-home') {
    event.preventDefault();
    state.authMode = 'login';
    renderAuth();
  }
  if (action === 'toggle-password') {
    const input = $(`#${control.dataset.target}`);
    input.type = input.type === 'password' ? 'text' : 'password';
    control.setAttribute('aria-pressed', String(input.type === 'text'));
    control.setAttribute('aria-label', input.type === 'text' ? 'Ocultar senha' : 'Mostrar senha');
    setIcon($('use', control), input.type === 'text' ? 'eyeOff' : 'eye');
  }
  if (action === 'clear-search') {
    state.query = '';
    state.page = 1;
    render();
    control.parentElement.querySelector('input[name="search"]')?.focus();
  }
  if (action === 'export') exportCSV();
  if (action === 'reload') location.reload();
  if (action === 'dismiss-toast') {
    state.toast = '';
    clearTimeout(toastTimer);
    setHidden('#toast-region', true);
  }
});

root.addEventListener('pointerover', event => {
  const bar = event.target.closest?.('[data-chart-tooltip]');
  if (bar) showChartTooltip(bar, event.clientX, event.clientY);
});

root.addEventListener('pointermove', event => {
  const bar = event.target.closest?.('[data-chart-tooltip]');
  if (bar) showChartTooltip(bar, event.clientX, event.clientY);
});

root.addEventListener('pointerout', event => {
  const bar = event.target.closest?.('[data-chart-tooltip]');
  const nextBar = event.relatedTarget?.closest?.('[data-chart-tooltip]');
  if (bar && bar !== nextBar) hideChartTooltip();
});

root.addEventListener('focusin', event => {
  const bar = event.target.closest?.('[data-chart-tooltip]');
  if (!bar) return;
  const bounds = bar.getBoundingClientRect();
  showChartTooltip(bar, bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
});

root.addEventListener('focusout', event => {
  const bar = event.target.closest?.('[data-chart-tooltip]');
  const nextBar = event.relatedTarget?.closest?.('[data-chart-tooltip]');
  if (bar && !nextBar) hideChartTooltip();
});

root.addEventListener('input', event => {
  const target = event.target;
  if (target.name === 'search') {
    state.query = target.value;
    state.page = 1;
    render();
    target.focus();
    target.setSelectionRange(state.query.length, state.query.length);
  }

  if (target.form?.id === 'editor-form' || target.form?.id === 'settings-form') {
    state.dirty = true;
    if (target.form.id === 'settings-form') {
      state.settingsDraft = Object.fromEntries(new FormData(target.form));
    }
  }
});

root.addEventListener('change', event => {
  const target = event.target;
  if (target.matches('[data-month-select]')) {
    state.month = target.value;
    state.page = 1;
    render();
  }
  if (target.form?.id === 'editor-form') {
    state.dirty = true;
    if (state.editor.type === 'record') updateRecordPreview(target.form);
  }
  if (target.form?.id === 'settings-form') {
    state.dirty = true;
    state.settingsDraft = Object.fromEntries(new FormData(target.form));
  }
});

root.addEventListener('submit', event => {
  const form = event.target;
  event.preventDefault();
  if (form.id === 'auth-login-form' || form.id === 'auth-register-form') {
    submitAuth(form);
  } else if (form.id === 'editor-form' && state.editor?.type === 'building') {
    submitBuilding(form);
  } else if (form.id === 'editor-form' && state.editor?.type === 'record') {
    submitRecord(form);
  } else if (form.id === 'settings-form') {
    submitSettings(form);
  }
});

document.addEventListener('keydown', event => {
  const dialog = $('.modal', $('#modal-root'));
  if ($('#modal-root').hidden) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    if (state.modalType === 'editor') closeEditor();
    else if (state.modalType === 'confirm') cancelConfirmation();
    else closeModalDom();
  }
  if (event.key === 'Tab') {
    const focusable = $$('button:not(:disabled), input:not(:disabled), select:not(:disabled), [href]', dialog)
      .filter(node => !node.closest('[hidden]'));
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});

let chartResizeFrame = 0;
window.addEventListener('resize', () => {
  cancelAnimationFrame(chartResizeFrame);
  chartResizeFrame = requestAnimationFrame(() => {
    if (!state.session) return;
    if (state.route === 'overview') drawTrendChart($('[data-chart="trend"]'), state.data);
    else if (state.route === 'reports') drawComparisonChart($('[data-chart="comparison"]'), rowsFor(state.data, state.month));
    else if (state.route.startsWith('building/')) {
      const buildingId = state.route.split('/')[1];
      if (state.data.buildings.some(building => building.id === buildingId)) {
        drawTrendChart($('[data-chart="building"]'), state.data, buildingId, 'building');
      }
    }
  });
});

window.addEventListener('hashchange', () => {
  const target = routeFromHash();
  if (state.dirty) {
    location.hash = `/${state.route}`;
    return;
  }
  state.route = target;
  state.query = '';
  state.page = 1;
  render();
});

window.addEventListener('beforeunload', event => {
  if (!state.dirty) return;
  event.preventDefault();
  event.returnValue = '';
});

async function initialize() {
  if (!document.querySelector('#app')) {
    const mount = document.querySelector('#app-root');
    if (!mount) throw new Error('O ponto de montagem da aplicação não existe.');

    const layoutResponse = await fetch(`${import.meta.env.BASE_URL}shared/layout.html`);
    if (!layoutResponse.ok) throw new Error(`Não foi possível carregar o layout (${layoutResponse.status}).`);
    const layoutDocument = new DOMParser().parseFromString(await layoutResponse.text(), 'text/html');
    mount.replaceChildren(...layoutDocument.body.childNodes);
    root = document.querySelector('#app');

    const pages = ['overview', 'buildings', 'consumption', 'alerts', 'reports'];
    for (const page of pages) {
      const pageUrl = page === 'overview'
        ? `${import.meta.env.BASE_URL}index.html`
        : `${import.meta.env.BASE_URL}pages/${page}.html`;
      const response = await fetch(pageUrl);
      if (!response.ok) throw new Error(`Não foi possível carregar a página "${page}" (${response.status}).`);
      const pageDocument = new DOMParser().parseFromString(await response.text(), 'text/html');
      const template = pageDocument.querySelector('template');
      if (!template) throw new Error(`A página "${page}" não contém um template.`);
      template.id = `page-${page}-template`;
      root.append(template);
    }
  }

  let startupError = '';
  if (state.session) {
    try {
      state.data = mapAccountData(await api.loadAccount(state.session.token), state.data);
      const latestMonth = [...state.data.records].sort((a, b) => b.month.localeCompare(a.month))[0]?.month;
      if (latestMonth) state.month = latestMonth;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        state.session = null;
        state.data = emptyData();
        sessionStorage.removeItem(SESSION_KEY);
        startupError = 'Sua sessão expirou. Entre novamente para continuar.';
      } else {
        startupError = error.message;
      }
    }
  }

  render();
  if (startupError) notify(startupError);
}

initialize().catch(error => {
  console.error(error);
});

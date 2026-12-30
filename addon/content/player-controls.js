/* The UI receives plain snapshots; only the host adapter can perform actions. */
let state = { provider: '', locale: '', voice: '', speed: 1, volume: 100, automatic: true, playing: false, active: false, expanded: false,
  buffering: false, loading: true, error: null, providers: [], locales: [], voices: [], favorites: [], chooseVoice: false };
/** When an entry or language was just picked: the next list to choose from opens once the Player has no voice (issue #224). */
let followUp = 0;
const FOLLOW_UP_MS = 2000;
let strings = {};
let variant = new URLSearchParams(location.search).get('variant') || 'top';
let popover = null, anchor = null, refreshPopover = null;
const $ = selector => document.querySelector(selector);
const text = key => strings[key] || ({ play: 'Play', pause: 'Pause', provider: 'Provider', locale: 'Locale', voice: 'Voice', speed: 'Speed', volume: 'Volume', layout: 'Layout', replacements: 'Replacements', options: 'Options', previousParagraph: 'Skip to Previous Paragraph', previousSentence: 'Skip to Previous Sentence', nextSentence: 'Skip to Next Sentence', nextParagraph: 'Skip to Next Paragraph', automatic: 'Automatic scroll', manual: 'Manual scroll', partial: 'Partially automatic scrolling', bottom: 'Bottom bar', floating: 'Floating panel', top: 'Top bar', search: 'Search', pricing: 'Pricing', empty: 'No matches', loading: 'Loading voices…', 'no-voices': 'No voices available', favorite: 'Favorite', unfavorite: 'Unfavorite', retry: 'Retry', buffering: 'Buffering…' }[key] || key);
const formatSpeed = value => Number(value).toFixed(2) + '×';
const escapeHTML = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const choices = key => state[key === 'provider' ? 'providers' : key === 'locale' ? 'locales' : 'voices'];
const selectedLabel = key => choices(key).find(option => option.value === state[key])?.label || text(key);
const selectedTime = () => state.voices.find(option => option.value === state.voice && option.time) || null;
/** A Zotero voice's time left, gray, red under 3 minutes (issue #140); null for any other voice. */
function timeLeft(option) {
  if (!option?.time) return null;
  const span = document.createElement('span'); span.className = 'time-left' + (option.low ? ' low' : ''); span.textContent = option.time;
  return span;
}
function send(action, value) { window.zttsCommand?.(action, value); }
function notifyHeight() { window.zttsResizePreview?.(variant === 'B' ? ($('.player')?.getBoundingClientRect().height || 108) : popover ? 460 : 34); }
function closePopover(resize = true) {
  anchor?.setAttribute('aria-expanded', 'false'); popover?.remove();
  popover = null; anchor = null; refreshPopover = null;
  if (resize) notifyHeight();
}
function field(key) {
  return `<div class="field ${key === 'voice' ? 'voice' : ''}"><button class="picker" data-pick="${key}" aria-haspopup="dialog" aria-expanded="false"><span class="value">${escapeHTML(selectedLabel(key))}</span>${key === 'voice' ? '<span class="time-left" hidden></span>' : ''}<span class="chevron" aria-hidden="true"></span></button></div>`;
}
const layoutControl = `<button class="adjust layout-menu" aria-haspopup="dialog" aria-expanded="false"><svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true"><rect x="2.5" y="3.5" width="15" height="13" rx="1" stroke="currentColor" stroke-width="1.25"/><path d="M3 7h14M3 13h14" stroke="currentColor" stroke-width="1.25"/></svg></button>`;
// Replacements (issue #237): "A→B", drawn in the Player's own 20 px line style
const replacementsControl = '<button class="adjust replacements" type="button"><svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1.75 14.5 4.75 5.5l3 9M2.85 11.25h3.8"/><path d="M9 10h3.5M11 8.25 12.75 10 11 11.75"/><path d="M14.25 5.5v9M14.25 5.5h2.1a2.25 2.25 0 0 1 0 4.5h-2.1M14.25 10h2.5a2.25 2.25 0 0 1 0 4.5h-2.5"/></svg></button>';
const remainingControl = '<div class="remaining-time" hidden></div>';
const playControl = '<button class="play" type="button"></button>';
const skipControl = action => `<button class="skip" data-navigate="${action}" type="button">${nativeNavigation[action]}</button>`;
function render() {
  // The outgoing DOM still has the previous layout's dimensions.
  closePopover(false);
  $('#player-root').innerHTML = `<section class="player ${variant === 'B' ? 'layout-B' : 'layout-A'} ${variant === 'top' ? 'layout-top' : ''}" aria-label="OpenReader">
    <div class="identity"><button class="options-toggle" type="button" aria-controls="player-choices">${nativeOptions}</button><span class="grip" aria-hidden="true">OpenReader ⠿</span>${variant === 'B' ? layoutControl : ''}</div>
    ${variant === 'B' ? `<div class="transport">${skipControl('previousParagraph')}${skipControl('previousSentence')}${playControl}${skipControl('nextSentence')}${skipControl('nextParagraph')}</div>` : playControl}
    <div class="voice-group" id="player-choices">${field('provider')}${field('locale')}${field('voice')}</div>
    ${variant === 'B' ? remainingControl : ''}
    <div class="controls"><button class="adjust" data-adjust="speed" aria-haspopup="dialog">${speedIcon}<span class="adjust-value"></span></button><button class="adjust mode"></button><button class="adjust" data-adjust="volume" aria-haspopup="dialog">${volumeIcon}<span class="adjust-value"></span></button>${variant === 'B' ? '' : remainingControl}<button class="status-button" hidden>!</button>${replacementsControl}${variant === 'B' ? '' : layoutControl}</div>
  </section>`;
  document.querySelectorAll('[data-pick]').forEach(button => { button.onclick = () => openPicker(button, button.dataset.pick); });
  document.querySelectorAll('[data-adjust]').forEach(button => { button.onclick = () => openRange(button, button.dataset.adjust); });
  $('.play').onclick = () => send('play');
  $('.options-toggle').onclick = () => { closePopover(); send('options'); };
  document.querySelectorAll('[data-navigate]').forEach(button => { button.onclick = () => send('navigate', button.dataset.navigate); });
  $('.mode').onclick = () => send('automatic', !state.automatic);
  $('.layout-menu').onclick = () => openLayoutMenu($('.layout-menu'));
  $('.replacements').onclick = () => { closePopover(); send('replacements'); };
  $('.status-button').onclick = () => openStatus($('.status-button'));
  if (variant === 'B') makeDraggable($('.grip'));
  updateControls();
  notifyHeight();
}
function updateControls() {
  const play = $('.play');
  if (!play) return;
  const playingLabel = text(state.playing ? 'pause' : 'play');
  play.innerHTML = state.playing ? nativePause : nativePlay;
  play.title = state.waitingForVoice || (state.buffering ? text('buffering') : playingLabel);
  play.setAttribute('aria-label', state.waitingForVoice || playingLabel);
  play.setAttribute('aria-pressed', String(state.playing));
  play.dataset.buffering = String(state.buffering || !!state.waitingForVoice);
  // A saved voice may already be chosen even while its Provider's list has not arrived.
  play.disabled = (!state.active && !state.voices.length && !state.hasSavedVoice) || !!state.chooseVoice || !!state.waitingForVoice;
  for (const button of document.querySelectorAll('[data-navigate]')) {
    button.title = text(button.dataset.navigate); button.setAttribute('aria-label', button.title); button.disabled = !state.active;
  }
  const options = $('.options-toggle');
  options.title = text('options'); options.setAttribute('aria-label', options.title);
  options.setAttribute('aria-expanded', String(!!state.expanded));
  options.setAttribute('aria-pressed', String(!!state.expanded));
  const collapsed = variant === 'B' && !state.expanded;
  const player = $('.player');
  const hasRemaining = !!state.remaining?.length;
  const changed = player.classList.contains('collapsed') !== collapsed || player.classList.contains('has-remaining') !== hasRemaining;
  if (changed) closePopover(false);
  player.classList.toggle('collapsed', collapsed);
  player.classList.toggle('has-remaining', hasRemaining);
  const remaining = $('.remaining-time');
  remaining.hidden = !hasRemaining;
  const lines = state.remaining || [];
  remaining.title = lines.map(line => line.text).join(' · ');
  remaining.setAttribute('aria-label', remaining.title);
  remaining.replaceChildren(...lines.map(line => {
    const row = document.createElement('div'); row.className = 'remaining-line';
    row.textContent = line.text;
    return row;
  }));
  $('.voice-group').hidden = collapsed;
  if (changed) notifyHeight();
  for (const key of ['provider', 'locale', 'voice']) {
    const button = document.querySelector(`[data-pick="${key}"]`);
    button.querySelector('.value').textContent = selectedLabel(key);
    button.title = `${text(key)}: ${selectedLabel(key)}`;
    if (key === 'voice') {
      const option = selectedTime(), time = button.querySelector('.time-left');
      time.hidden = !option; time.textContent = option?.time || ''; time.classList.toggle('low', !!option?.low);
      if (option) button.title += ` · ${option.time}`;
    }
    button.setAttribute('aria-label', button.title);
    button.disabled = choices(key).length === 0 || (key !== 'provider' && !state.provider);
  }
  for (const key of ['speed', 'volume']) {
    const button = $(`[data-adjust="${key}"]`);
    const value = key === 'speed' ? formatSpeed(state.speed) : `${state.volume}%`;
    button.querySelector('.adjust-value').textContent = value;
    button.title = text(key);
    button.setAttribute('aria-label', `${text(key)}: ${value}`);
  }
  const mode = $('.mode');
  const letter = state.followMode ?? (state.automatic ? 'A' : 'M');
  mode.textContent = letter;
  mode.classList.toggle('automatic', letter === 'A');
  mode.title = text({ A: 'automatic', P: 'partial', M: state.temporaryManual ? 'temporaryManual' : 'manual' }[letter]);
  mode.setAttribute('aria-label', mode.title);
  mode.setAttribute('aria-pressed', letter === 'P' ? 'mixed' : String(letter === 'A'));
  $('.layout-menu').title = text('layout'); $('.layout-menu').setAttribute('aria-label', text('layout'));
  $('.replacements').title = text('replacements'); $('.replacements').setAttribute('aria-label', text('replacements'));
  const status = $('.status-button');
  // A replacement skipped for taking too long (issue #237) shows here too, after any error
  const problem = state.error || state.warning;
  // A missing Language leaves an empty voice list by design (#224).
  status.hidden = !problem && (!!state.voices.length || !!state.locales.length);
  status.textContent = problem ? '!' : '…';
  status.title = problem || text(state.loading ? 'loading' : 'no-voices');
  status.setAttribute('aria-label', status.title);
}
let placing = false;
function place() {
  if (!popover || !anchor || placing) return;
  placing = true;
  try {
    if (variant !== 'B') notifyHeight();
    const rect = anchor.getBoundingClientRect();
    popover.style.width = Math.min(305, innerWidth - 20) + 'px';
    popover.style.left = Math.max(10, Math.min(rect.left, innerWidth - popover.offsetWidth - 10)) + 'px';
    if (variant === 'A') {
      popover.style.top = 'auto'; popover.style.bottom = '42px';
      popover.style.maxHeight = 'min(290px, calc(100vh - 52px))';
    } else if (variant === 'top') {
      popover.style.bottom = 'auto'; popover.style.top = '42px';
      popover.style.maxHeight = 'min(290px, calc(100vh - 52px))';
    } else {
      // Measure content independently of its previous constrained scroll area.
      const list = popover.querySelector('.option-list');
      const height = Math.min(290, popover.scrollHeight + 2 + (list ? list.scrollHeight - list.clientHeight : 0));
      const raw = window.zttsPlaceMenu?.(JSON.stringify({ top: rect.top, bottom: rect.bottom, height }));
      let position;
      if (raw) position = JSON.parse(raw);
      else {
        // Standalone preview has no expanding host frame.
        const below = Math.max(0, innerHeight - rect.bottom - 18), above = Math.max(0, rect.top - 18);
        const down = height <= below || (height > above && below >= above);
        const available = Math.min(height, down ? below : above);
        position = { top: down ? rect.bottom + 8 : rect.top - 8 - available, height: available, side: down ? 'below' : 'above' };
      }
      popover.style.bottom = 'auto'; popover.style.top = position.top + 'px';
      popover.style.maxHeight = position.height + 'px'; popover.dataset.side = position.side;
    }
    popover.style.visibility = 'visible';
  } finally { placing = false; }
}
function createPopover(button, label) {
  if (anchor === button || button.getAttribute('aria-expanded') === 'true') { closePopover(); return false; }
  closePopover(false); anchor = button;
  popover = document.createElement('div'); popover.className = 'popover'; popover.style.visibility = 'hidden';
  popover.setAttribute('role', 'dialog'); popover.setAttribute('aria-label', label);
  document.body.append(popover); button.setAttribute('aria-expanded', 'true'); return true;
}
function openPicker(button, key) {
  if (!createPopover(button, text(key))) return;
  let search = null;
  if (key !== 'provider') {
    search = document.createElement('input'); search.type = 'search'; search.placeholder = text('search'); search.setAttribute('aria-label', text('search'));
    popover.append(search);
  }
  popover.classList.add('picker-popover');
  const list = document.createElement('div'); list.className = 'option-list'; popover.append(list);
  const expandedModels = new Set();
  const collapsedMatches = new Set();
  function update() {
    const scrollTop = list.scrollTop;
    const focused = list.contains(document.activeElement) ? document.activeElement : null;
    let nextFocus = null;
    list.replaceChildren();
    const favorites = new Set(state.favorites);
    let values = [...choices(key)];
    if (key === 'voice') values.sort((a, b) => Number(favorites.has(b.value)) - Number(favorites.has(a.value)));
    const query = (search?.value || '').toLocaleLowerCase();
    values = values.filter(option => option.label.toLocaleLowerCase().includes(query) || option.value.toLocaleLowerCase().includes(query));
    function appendVoice(value) {
      const labelText = value.speaker || value.label;
      const row = document.createElement('div'); row.className = 'option-row';
      if (key === 'voice') {
        const heart = document.createElement('button'); const favorite = favorites.has(value.value);
        heart.className = 'favorite-heart' + (favorite ? ' favorite' : ''); heart.textContent = favorite ? '♥' : '♡';
        heart.setAttribute('aria-pressed', String(favorite)); heart.setAttribute('aria-label', `${text(favorite ? 'unfavorite' : 'favorite')} ${value.label}`);
        heart.dataset.value = value.value;
        if (focused?.dataset.value === value.value && focused.classList.contains('favorite-heart')) nextFocus = heart;
        heart.onclick = () => send('favorite', value.value); row.append(heart);
      }
      const option = document.createElement('button'); option.className = 'option' + (state[key] === value.value ? ' chosen' : '');
      const time = timeLeft(value);
      if (time) {
        const label = document.createElement('span'); label.className = 'option-label'; label.textContent = value.label;
        option.classList.add('has-time'); option.append(label, time); option.title = `${value.label} · ${value.time}`;
      } else { option.textContent = labelText; option.title = value.label; }
      option.onclick = () => {
        closePopover();
        // A new entry or language leaves the voice to choose: its list follows
        if (key !== 'voice' && value.value !== state[key]) followUp = Date.now();
        send(key, value.value); button.focus({ preventScroll: true });
      };
      option.dataset.value = value.value;
      if (focused?.dataset.value === value.value && focused.classList.contains('option')) nextFocus = option;
      row.append(option); list.append(row);
    }
    if (key === 'voice' && state.provider === 'openrouter' && !state.openRouterModel) {
      const groups = new Map();
      for (const value of values) {
        const group = groups.get(value.model) || [];
        group.push(value);
        groups.set(value.model, group);
      }
      for (const [model, voices] of groups) {
        const heading = document.createElement('div'); heading.className = 'option-row model-heading';
        const toggle = document.createElement('button'); toggle.className = 'model-toggle';
        const expanded = query ? !collapsedMatches.has(model) : expandedModels.has(model);
        toggle.dataset.model = model; toggle.textContent = model;
        toggle.setAttribute('aria-expanded', String(expanded));
        toggle.onclick = () => {
          const toggled = query ? collapsedMatches : expandedModels;
          if (toggled.has(model)) toggled.delete(model);
          else toggled.add(model);
          update();
        };
        const price = document.createElement('button'); price.className = 'model-price';
        price.dataset.model = model; price.textContent = text('pricing');
        price.setAttribute('aria-label', model + ' · ' + text('pricing'));
        price.onclick = () => send('model-price', voices[0].value);
        if (focused?.dataset.model === model) nextFocus = focused.classList.contains('model-price') ? price : toggle;
        heading.append(toggle, price); list.append(heading);
        if (expanded) voices.forEach(appendVoice);
      }
    } else {
      if (key === 'voice' && state.provider === 'openrouter' && state.openRouterModel && values.length) {
        const price = document.createElement('button'); price.className = 'model-price';
        price.textContent = text('pricing'); price.onclick = () => send('model-price', values[0].value);
        if (focused?.classList.contains('model-price')) nextFocus = price;
        list.append(price);
      }
      values.forEach(appendVoice);
    }
    if (!values.length) { const empty = document.createElement('div'); empty.className = 'empty'; empty.textContent = text('empty'); list.append(empty); }
    place(); list.scrollTop = scrollTop;
    if (focused) (nextFocus || search || list.querySelector('button') || button).focus({ preventScroll: true });
  }
  refreshPopover = update; if (search) search.oninput = () => { collapsedMatches.clear(); list.scrollTop = 0; update(); }; update();
  (search || list.querySelector('button'))?.focus({ preventScroll: true });
}
function openRange(button, key) {
  if (!createPopover(button, text(key))) return;
  const speed = key === 'speed';
  popover.innerHTML = `<div class="range-title"><span>${escapeHTML(text(key))}</span><strong></strong></div><input type="range" min="${speed ? .5 : 0}" max="${speed ? 3 : 100}" step="${speed ? .05 : 1}"><div class="presets"></div>`;
  const input = popover.querySelector('input'); input.setAttribute('aria-label', text(key));
  const strong = popover.querySelector('strong');
  const format = value => speed ? formatSpeed(value) : value + '%';
  const update = value => { input.value = value; strong.textContent = format(value); };
  input.oninput = () => { update(input.value); send(key, Number(input.value)); };
  for (const value of speed ? [.5, 1, 1.5, 2, 2.5, 3] : [0, 25, 50, 80, 100]) {
    const preset = document.createElement('button'); preset.textContent = format(value);
    preset.onclick = () => { update(value); send(key, value); }; popover.querySelector('.presets').append(preset);
  }
  refreshPopover = () => update(state[key]); update(state[key]); place(); input.focus({ preventScroll: true });
}
function openLayoutMenu(button) {
  if (!createPopover(button, text('layout'))) return;
  for (const [value, label] of [['A', 'bottom'], ['top', 'top'], ['B', 'floating']]) {
    const option = document.createElement('button'); option.className = 'option layout-option' + (variant === value ? ' chosen' : '');
    option.setAttribute('aria-pressed', String(variant === value)); option.textContent = text(label);
    option.onclick = () => { closePopover(); window.zttsSwitchLayout?.(value); }; popover.append(option);
  }
  place(); popover.querySelector('button')?.focus({ preventScroll: true });
}
function openStatus(button) {
  if (!createPopover(button, 'OpenReader')) return;
  const message = document.createElement('div'); message.className = 'error-message';
  popover.append(message);
  let retry = null;
  refreshPopover = () => {
    if (button.hidden) { closePopover(); return; }
    message.textContent = state.error || state.warning || text(state.loading ? 'loading' : 'no-voices');
    const operation = state.retry === undefined ? 'catalog' : state.retry;
    const show = operation && (state.error || (!state.loading && !state.voices.length && !state.locales.length));
    // Keep focus across ordinary updates, but never rebind a focused
    // listing button to an operation that can start speech (#504).
    if (retry && (!show || retry.dataset.operation !== operation)) {
      retry.remove();
      retry = null;
    }
    if (show && !retry) {
      retry = document.createElement('button');
      retry.className = 'retry';
      retry.dataset.operation = operation;
      retry.onclick = () => { closePopover(); send('retry', operation); };
      popover.append(retry);
    }
    if (retry) retry.textContent = text('retry');
  };
  refreshPopover();
  place();
}
function makeDraggable(handle) {
  handle.onpointerdown = event => {
    if (event.button !== 0) return;
    closePopover(); let x = event.screenX, y = event.screenY; handle.setPointerCapture(event.pointerId);
    handle.onpointermove = next => { window.zttsMovePreview?.(next.screenX - x, next.screenY - y); x = next.screenX; y = next.screenY; };
    handle.onpointerup = handle.onpointercancel = () => { handle.onpointermove = null; };
  };
}
window.zttsSetLayout = next => { if (!['A', 'B', 'top'].includes(next)) return; variant = next; render(); };
/** After an entry or language pick that left no voice: the voice list, or the language list when that is empty too. */
function openNextChoice() {
  if (!followUp) return;
  if (Date.now() - followUp > FOLLOW_UP_MS) { followUp = 0; return; }
  if (!state.chooseVoice) return;
  followUp = 0;
  const key = state.locale ? 'voice' : 'locale';
  const button = document.querySelector(`[data-pick="${key}"]`);
  if (button && !popover && choices(key).length) openPicker(button, key);
}
window.zttsUpdate = json => { const next = JSON.parse(json); strings = next.strings || {}; state = next; updateControls(); refreshPopover?.(); place(); openNextChoice(); };
document.addEventListener('pointerdown', event => { if (popover && !popover.contains(event.target) && !anchor.contains(event.target)) closePopover(); });
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && popover) { const previous = anchor; closePopover(); previous?.focus({ preventScroll: true }); event.stopPropagation(); }
  if (popover && !event.target.matches('input') && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
    const buttons = [...popover.querySelectorAll('button')]; const index = buttons.indexOf(document.activeElement);
    const next = buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length];
    next?.focus({ preventScroll: true });
    const list = popover.querySelector('.option-list');
    if (list && next && list.contains(next)) {
      const box = next.getBoundingClientRect(), viewport = list.getBoundingClientRect();
      if (box.top < viewport.top) list.scrollTop -= viewport.top - box.top;
      else if (box.bottom > viewport.bottom) list.scrollTop += box.bottom - viewport.bottom;
    }
    event.preventDefault();
  }
});
window.addEventListener('resize', place);
// A menu closes when the user turns to anything outside the Player, and the
// frame gives back the 460 px it lies over the page with (#213). A click in
// the document moves the focus out of this page; a click on the reader's own
// toolbar or sidebar keeps it here, so the host calls zttsClosePopover then.
window.zttsClosePopover = () => { if (popover) closePopover(); };
window.addEventListener('blur', window.zttsClosePopover);
render();

import type { AccuseRequest, AccuseResponse, InitResponse, LeaderboardResponse, LocText, PlayerHubResponse, RefuteResponse, ShareResponse } from '../shared/types/api';
import { navigateTo } from '@devvit/web/client';
import { detectiveIds, detectiveOrDefault, type DetectiveId } from '../shared/types/detective';
import { detectives } from './detective-roster';
import { english, indonesian } from './player-copy';
import { StationAudio } from './station-audio';
import { requestInvestigationTour } from './investigation-tour';
import enCase from '../shared/i18n/en/case.json';
import idCase from '../shared/i18n/id/case.json';
import './player-menu.css';

type RailPage = 'profile' | 'ranks' | 'calendar' | 'accuse' | 'options' | 'guide' | 'analysis';
type Page = RailPage | 'detectives';
type Copy = typeof english;
type Status = PlayerHubResponse['calendar'][number]['status'];
const browserLanguage = navigator.language.startsWith('id') ? 'id' : 'en';
const paths: Record<RailPage | 'streak' | 'check' | 'back' | 'search' | 'interview' | 'share', string> = {
  analysis: 'M3 4h7v7H3Zm11 9h7v7h-7ZM10 8h6a2 2 0 0 1 2 2v3',
  share: 'M12 15V3m-4 4 4-4 4 4M5 11v10h14V11',
  guide: 'M3 5h7l2 2 2-2h7v14h-7l-2 2-2-2H3ZM12 7v14',
  search: 'M15 10a5 5 0 1 1-10 0 5 5 0 0 1 10 0Zm-1 4 6 6',
  interview: 'M4 5h16v11H9l-5 4ZM8 9h8m-8 3h5',
  check: 'M5 12l4 4 10-10',
  back: 'M10 5l-7 7 7 7M3 12h18',
  streak: 'M13 2c1 5 5 6 5 11a6 6 0 1 1-12 0c0-3 2-5 3-6 0 3 1 3 2 4 1-2 2-4 2-9ZM10 16c0 1 1 2 2 2s2-1 2-2-1-2-2-3c0 1-2 2-2 3Z',
  options: 'M4 5h16M4 12h16M4 19h16M8 3v4m8 3v4M10 17v4',
  profile: 'M20 21v-2a5 5 0 0 0-5-5H9a5 5 0 0 0-5 5v2M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  ranks: 'M8 3h8v8a4 4 0 0 1-8 0V3Zm0 2H4v3a4 4 0 0 0 4 4m8-7h4v3a4 4 0 0 1-4 4m-4 3v5m-4 1h8',
  calendar: 'M5 5h14v16H5V5Zm0 5h14M8 3v4m8-4v4m-7 7h2m2 0h2m-6 3h2m2 0h2',
  accuse: 'M5 21h14M7 17h10M8 4h8l2 5-6 4-6-4 2-5Zm4 9v4',
};

function node<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function button(text: string, action: () => void, className = 'hub-button') {
  const el = node('button', text, className);
  el.type = 'button';
  el.addEventListener('click', action);
  return el;
}

function drawIcon(name: keyof typeof paths) {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(icon.namespaceURI, 'path');
  path.setAttribute('d', paths[name]);
  icon.append(path);
  return icon;
}

function portrait(id: DetectiveId) {
  const image = node('img', undefined, 'detective-portrait');
  image.src = detectives[id].portrait;
  image.alt = '';
  image.width = image.height = 256;
  image.dataset.detective = id;
  return image;
}

class ApiError extends Error {
  constructor(readonly status: number, readonly code?: string) { super(code || String(status)); }
}

async function api<T>(route: string, init?: RequestInit): Promise<T> {
  const response = await fetch('/api/' + route, { cache: 'no-store', ...init });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw new ApiError(response.status, error?.error?.code);
  }
  const data = await response.json();
  if (data?.v !== 1) throw new Error('Unsupported API response');
  return data as T;
}

const completed = (status: Status) => status !== 'UNPLAYED' && status !== 'IN_PROGRESS';

export function mountPlayerMenu(host: HTMLElement, mode: 'splash' | 'game', refreshScene?: () => void) {
  const audio = new StationAudio();
  let calendarTab: 'log' | 'career' = 'log';
  let lang = browserLanguage;
  let copy: Copy = lang === 'id' ? indonesian : english;
  let profile: PlayerHubResponse | undefined;
  let page: Page = 'calendar';
  let scope: 'day' | 'week' = 'day';
  let requestId = 0;
  let opener: HTMLButtonElement | undefined;
  let busy = false;
  let levelError = false;
  let playingDate: string | undefined;
  let resultShown = false;

  const rail = node('nav', undefined, 'player-rail');
  rail.setAttribute('aria-label', 'CaseClosed');
  const menuButtons = new Map<RailPage, HTMLButtonElement>();
  for (const item of (mode === 'game' ? ['profile', 'ranks', 'calendar', 'guide', 'analysis', 'accuse', 'options'] : ['profile', 'ranks', 'calendar', 'options']) as RailPage[]) {
    const itemButton = button('', () => open(item, itemButton), 'player-rail-button');
    itemButton.dataset.menu = item;
    itemButton.append(node('span', copy[item], 'rail-label'));
    itemButton.prepend(drawIcon(item));
    itemButton.setAttribute('aria-haspopup', 'dialog');
    itemButton.title = copy[item];
    menuButtons.set(item, itemButton);
    rail.append(itemButton);
  }
  const streak = button('', () => open('calendar', streak), 'streak-flag');
  const streakCount = node('b');
  const streakLabel = node('span', copy.streak);
  streak.hidden = true;
  streak.setAttribute('aria-haspopup', 'dialog');
  streak.append(drawIcon('streak'), streakCount, streakLabel);
  const dialog = node('dialog', undefined, 'player-dialog');
  dialog.setAttribute('aria-labelledby', 'player-dialog-title');
  const header = node('header');
  const title = node('h2');
  title.id = 'player-dialog-title';
  const close = button(copy.close, () => dialog.close(), 'hub-close');
  header.append(title, close);
  const body = node('div', undefined, 'player-dialog-body');
  dialog.append(header, body);
  host.append(rail, dialog);
  if (mode === 'splash') host.append(streak);
  const tapTarget = host.closest('main') ?? host;
  tapTarget.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest('button:not(:disabled):not([aria-disabled="true"])')) audio.tap();
  });
  dialog.addEventListener('close', () => { requestId++; opener?.focus(); });
  dialog.addEventListener('keydown', event => event.stopPropagation());
  if (mode === 'splash') {
    const howTo = button('', () => open('guide', howTo), 'splash-guide');
    howTo.append(drawIcon('guide'), node('span', copy.guide));
    howTo.setAttribute('aria-haspopup', 'dialog');
    document.querySelector('.mission-footer')?.append(howTo);
    menuButtons.set('guide', howTo);
    document.querySelector<HTMLButtonElement>('#start-button')?.addEventListener('click', event => {
      const today = profile?.calendar.at(-1)?.status;
      if (!today || !completed(today)) return;
      event.preventDefault();
      open('accuse', event.currentTarget as HTMLButtonElement);
    }, { capture: true });
  }

  function syncCopy() {
    copy = lang === 'id' ? indonesian : english;
    close.textContent = copy.close;
    streakLabel.textContent = copy.streak;
    for (const [key, el] of menuButtons) {
      const label = el.lastChild;
      if (label) label.textContent = copy[key];
      el.title = copy[key];
    }
  }

  function showRailPortrait(id: DetectiveId) {
    const profileButton = menuButtons.get('profile');
    const icon = profileButton?.firstElementChild;
    if (icon instanceof HTMLImageElement && icon.dataset.detective === id) return;
    icon?.replaceWith(portrait(id));
  }

  async function player() {
    profile = await api<PlayerHubResponse>('player');
    showRailPortrait(detectiveOrDefault(profile.avatarId));
    lang = profile.lang;
    syncCopy();
    const start = document.querySelector<HTMLElement>('#start-label');
    const today = profile.calendar.at(-1)?.status;
    if (start) start.textContent = today && completed(today) ? copy.viewResult : today === 'IN_PROGRESS' ? copy.continue : copy.start;
    const meta = document.querySelector<HTMLElement>('#daily-meta');
    if (meta) meta.textContent = copy[profile.rank] + ' · ' + copy.solved + ' ' + profile.solved.toLocaleString(lang);
    const dailyLabel = document.querySelector<HTMLElement>('#daily-label');
    const date = document.querySelector<HTMLTimeElement>('#daily-date');
    const state = document.querySelector<HTMLElement>('#mission-status');
    if (dailyLabel) dailyLabel.textContent = localCase('case.' + (profile.venue ?? 'radio') + '.theme.title', copy.daily);
    if (date) {
      date.dateTime = profile.today;
      date.textContent = new Intl.DateTimeFormat(lang, { month: 'short', day: 'numeric', timeZone: 'UTC' })
        .format(new Date(profile.today + 'T00:00:00Z'));
    }
    if (state && today) {
      const venue = localCase('case.venue.' + (profile.venue ?? 'radio'), '');
      const status = completed(today) ? copy[today] : today === 'IN_PROGRESS' ? copy.progress : copy.objective;
      state.textContent = venue ? venue + ' · ' + status : status;
    }
    streakCount.textContent = profile.streak.toLocaleString(lang);
    streak.hidden = false;
    streak.dataset.active = String(profile.streak > 0);
    return profile;
  }

  function simple(label: string, action?: () => void) {
    const message = node('p', label, 'hub-message');
    message.setAttribute('role', 'status');
    body.replaceChildren(message);
    if (action) body.append(button(copy.retry, action));
  }

  function open(next: Page, from?: HTMLButtonElement) {
    page = next;
    opener = from ?? opener;
    if (!dialog.open) dialog.showModal();
    void render();
  }

  async function render() {
    const ticket = ++requestId;
    dialog.dataset.page = page;
    title.textContent = copy[page];
    if (page === 'guide' && mode === 'splash') {
      showGuide();
      return;
    }
    if (page === 'options') {
      showOptions();
      return;
    }
    simple(copy.loading);
    try {
      const me = await player();
      if (ticket !== requestId) return;
      title.textContent = copy[page];
      if (page === 'profile') showProfile(me);
      else if (page === 'detectives') showDetectives(me, ticket);
      else if (page === 'calendar') showCalendar(me);
      else if (page === 'ranks') {
        const ranks = await api<LeaderboardResponse>('leaderboard?scope=' + scope);
        if (ticket === requestId) showRanks(ranks, me);
      } else {
        const session = await api<InitResponse>('init');
        if (ticket !== requestId) return;
        if (playingDate && playingDate !== session.case.date) return simple(copy.expired);
        if (page === 'guide') showGuide(session);
        else if (session.session.result) showResult(session.session.result, session, me);
        else if (page === 'analysis') showAnalysis(session, ticket);
        else showAccusation(session, ticket);
      }
    } catch (error) {
      if (ticket === requestId) simple(error instanceof ApiError && error.status === 401 ? copy.signin : copy.unavailable,
        error instanceof ApiError && error.status === 401 ? undefined : () => void render());
    }
  }

  const nextDate = (value: number) => new Intl.DateTimeFormat(lang, {
    weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(value);

  function stats(pairs: [string, string | number][]) {
    const dl = node('dl', undefined, 'hub-stats');
    for (const [label, number] of pairs) {
      const pair = node('div');
      pair.append(node('dt', label), node('dd', String(number)));
      dl.append(pair);
    }
    return dl;
  }

  function showOptions() {
    const mixer = node('div', undefined, 'radio-mixer');
    for (const channel of ['music', 'effects'] as const) {
      const strip = node('div', undefined, 'mixer-channel');
      const label = node('label', copy[channel]);
      label.htmlFor = 'volume-' + channel;
      const slider = node('input');
      slider.id = label.htmlFor;
      slider.type = 'range';
      slider.min = '0';
      slider.max = '100';
      slider.value = String(audio.get(channel));
      const value = node('output');
      value.htmlFor.add(slider.id);
      const update = () => {
        value.textContent = slider.value + '%';
        slider.style.setProperty('--level', slider.value + '%');
      };
      slider.addEventListener('input', () => {
        audio.set(channel, Number(slider.value));
        update();
      });
      update();
      strip.append(label, value, slider);
      mixer.append(strip);
    }
    const soundTest = node('button', copy.soundTest, 'hub-button mixer-test');
    soundTest.type = 'button';
    soundTest.addEventListener('click', event => {
      event.stopPropagation();
      audio.tap();
    });
    body.replaceChildren(mixer, soundTest);
  }

  function showProfile(me: PlayerHubResponse) {
    const user = node('div', undefined, 'hub-identity');
    const name = node('div');
    const avatar = detectiveOrDefault(me.avatarId);
    name.append(node('h3', me.name ? 'u/' + me.name : copy.profile),
      node('p', detectives[avatar].name + ' Â· ' + copy[me.rank]));
    user.append(portrait(avatar), name);
    const latest = me.calendar.at(-1)?.status ?? 'UNPLAYED';
    body.replaceChildren(user, button(copy.detectives, () => open('detectives'), 'hub-button profile-change'), careerProgress(me),
      stats([[copy.solved, me.solved], [copy.streak, me.streak], [copy.best, me.bestStreak], [copy.perfect, me.perfect]]),
      node('p', latest === 'UNPLAYED' ? copy.ready : latest === 'IN_PROGRESS' ? copy.progress : copy.finished, 'hub-note'));
  }

  function showDetectives(me: PlayerHubResponse, ticket: number) {
    let active = detectiveOrDefault(me.avatarId);
    let selected = active;
    let saving = false;

    const form = node('form', undefined, 'detective-picker');
    const stage = node('section', undefined, 'detective-stage');
    const frame = node('div', undefined, 'detective-frame');
    const details = node('div', undefined, 'detective-details');
    const name = node('h3');
    const status = node('p', undefined, 'detective-status');
    status.setAttribute('aria-live', 'polite');
    const statusLabel = node('span');
    const check = drawIcon('check');
    status.append(check, statusLabel);
    details.append(name, status);
    stage.append(frame, details);

    const roster = node('fieldset', undefined, 'detective-roster');
    roster.setAttribute('aria-label', copy.detectives);
    const back = button(copy.profile, () => open('profile'));
    back.prepend(drawIcon('back'));
    const submit = node('button', undefined, 'hub-button hub-primary');
    const submitLabel = node('span');
    submit.append(drawIcon('check'), submitLabel);
    submit.type = 'submit';
    const actions = node('div', undefined, 'detective-actions');
    actions.append(back, submit);
    const feedback = node('p', undefined, 'hub-error');
    feedback.setAttribute('role', 'status');

    const choices = new Map<DetectiveId, { input: HTMLInputElement; badge: HTMLSpanElement }>();
    for (const id of detectiveIds) {
      const card = node('label', undefined, 'detective-card');
      const input = node('input');
      input.type = 'radio';
      input.name = 'detective';
      input.value = id;
      input.checked = id === active;
      const tile = node('span', undefined, 'detective-tile');
      const badge = node('span', undefined, 'roster-active');
      badge.append(drawIcon('check'));
      const badgeLabel = node('span', copy.activeDetective, 'detective-visually-hidden');
      badge.append(badgeLabel);
      tile.append(portrait(id), node('strong', detectives[id].name), badge);
      card.append(input, tile);
      choices.set(id, { input, badge });
      roster.append(card);
      input.addEventListener('change', () => {
        selected = id;
        feedback.textContent = '';
        audio.tap();
        updatePreview();
        updateControls();
      });
    }

    function updatePreview() {
      if (frame.firstElementChild?.getAttribute('data-detective') !== selected) {
        frame.replaceChildren(portrait(selected));
        name.textContent = detectives[selected].name;
      }
      status.dataset.active = String(selected === active);
      statusLabel.textContent = selected === active ? copy.activeDetective : copy.avatarPlacement;
    }

    function updateControls() {
      const isActive = selected === active;
      submit.setAttribute('aria-disabled', String(saving || isActive));
      submitLabel.textContent = saving ? copy.savingDetective : copy.useDetective + ' ' + detectives[selected].name;
      back.disabled = saving;
      for (const [id, { input, badge }] of choices) {
        input.disabled = saving;
        badge.hidden = id !== active;
      }
    }

    updatePreview();
    updateControls();
    form.append(stage, roster, actions, feedback);
    body.replaceChildren(form);
    choices.get(active)?.input.focus({ preventScroll: true });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (selected === active || saving) return;
      saving = true;
      feedback.textContent = '';
      updateControls();
      try {
        const saved = await api<{ avatarId: DetectiveId }>('player/avatar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ avatarId: selected }),
        });
        active = saved.avatarId;
        showRailPortrait(active);
        if (profile) profile.avatarId = active;
      } catch {
        if (ticket === requestId && dialog.open) feedback.textContent = copy.saveError;
      } finally {
        saving = false;
        if (ticket === requestId && dialog.open) {
          updatePreview();
          updateControls();
        }
      }
    });
  }

  function showCalendar(me: PlayerHubResponse) {
    const dates = node('ol', undefined, 'hub-calendar');
    for (const entry of me.calendar) {
      const date = new Date(entry.date + 'T00:00:00Z');
      const day = new Intl.DateTimeFormat(lang, { weekday: 'short', timeZone: 'UTC' }).format(date);
      const tile = node('li', undefined, 'date-tile');
      tile.dataset.state = entry.status;
      const dateDisplay = node('time', day);
      dateDisplay.dateTime = entry.date;
      tile.append(dateDisplay, node('strong', String(date.getUTCDate())), node('small', copy[entry.status]));
      if (entry.date === me.today) {
        const seal = node('span', copy.day, 'today-seal');
        seal.setAttribute('aria-hidden', 'true');
        tile.prepend(seal);
      }
      if (entry.date === me.today) tile.setAttribute('aria-current', 'date');
      dates.append(tile);
    }
    const tabs = node('div', undefined, 'hub-tabs calendar-tabs');
    for (const tab of ['log', 'career'] as const) {
      const tabButton = button(tab === 'log' ? copy.weeklyLog : copy.career, () => {
        calendarTab = tab;
        showCalendar(me);
        body.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus();
      });
      tabButton.prepend(drawIcon(tab === 'log' ? 'calendar' : 'ranks'));
      tabButton.setAttribute('aria-pressed', String(calendarTab === tab));
      tabs.append(tabButton);
    }
    body.replaceChildren(tabs);
    if (calendarTab === 'log') {
      const brief = node('div', undefined, 'daily-brief');
      brief.dataset.venue = me.venue ?? 'radio';
      const current = me.calendar.at(-1)?.status ?? 'UNPLAYED';
      const description = node('div');
      description.append(node('h3', localCase('case.venue.' + (me.venue ?? 'radio'), copy.daily)), node('p', copy[current]));
      brief.append(drawIcon('calendar'), description);
      body.append(brief, dates, node('p', copy.next + ' · ' + nextDate(me.nextCaseAt), 'calendar-next'));
    } else {
      body.append(careerProgress(me),
        stats([[copy.solved, me.solved], [copy.perfect, me.perfect], [copy.streak, me.streak], [copy.best, me.bestStreak]]));
    }
  }

  function careerProgress(me: PlayerHubResponse) {
    const panel = node('section', undefined, 'career-progress');
    panel.append(drawIcon('ranks'), node('h3', copy[me.rank]));
    if (me.nextRank) {
      const label = copy.nextRank + ' · ' + copy[me.nextRank.rank];
      const progress = node('progress');
      progress.max = me.nextRank.minSolved;
      progress.value = me.solved;
      progress.setAttribute('aria-label', label);
      panel.append(progress, node('p', label + ' · ' + me.solved + '/' + me.nextRank.minSolved));
    }
    return panel;
  }

  function showRanks(value: LeaderboardResponse, me: PlayerHubResponse) {
    const heading = node('div', undefined, 'scoreboard-heading');
    const tabs = node('div', undefined, 'hub-tabs');
    for (const period of ['day', 'week'] as const) {
      const el = button(copy[period], async () => {
        if (scope === period) return;
        scope = period;
        await render();
        if (dialog.open && page === 'ranks') body.querySelector<HTMLButtonElement>('.hub-tabs [aria-pressed="true"]')?.focus();
      });
      el.setAttribute('aria-pressed', String(scope === period));
      tabs.append(el);
    }
    heading.append(tabs, node('p', value.periodKey, 'hub-period'));
    const leaders = node('ol', undefined, 'hub-podium');
    for (const entry of value.top.slice(0, 3)) {
      const avatar = detectiveOrDefault(entry.avatarId);
      const card = node('li', undefined, 'podium-place');
      card.dataset.rank = String(entry.rank);
      card.classList.toggle('my-rank', entry.isCurrentUser);
      const frame = node('div', undefined, 'podium-frame');
      frame.append(portrait(avatar), node('b', '#' + entry.rank, 'podium-rank'));
      card.append(frame, node('span', 'u/' + entry.username, 'podium-name'),
        node('small', detectives[avatar].name, 'podium-detective'),
        node('strong', entry.score.toLocaleString(lang), 'podium-score'));
      leaders.append(card);
    }
    const list = node('ol', undefined, 'hub-ranks');
    list.start = 4;
    for (const entry of value.top.slice(3)) {
      const avatar = detectiveOrDefault(entry.avatarId);
      const row = node('li');
      row.classList.toggle('my-rank', entry.isCurrentUser);
      const identity = node('div', undefined, 'score-identity');
      identity.append(node('span', 'u/' + entry.username), node('small', detectives[avatar].name));
      row.append(node('span', '#' + entry.rank), portrait(avatar), identity, node('strong', entry.score.toLocaleString(lang)));
      list.append(row);
    }
    body.replaceChildren(heading);
    if (leaders.childElementCount) body.append(leaders);
    else {
      const empty = node('div', undefined, 'hub-empty-score');
      empty.append(drawIcon('ranks'), node('p', copy.noScores));
      body.append(empty);
    }
    if (list.childElementCount) body.append(list);

    const personal = node('div', undefined, 'hub-personal-rank');
    const ownAvatar = detectiveOrDefault(value.me?.avatarId ?? me.avatarId);
    const label = node('div', undefined, 'score-identity');
    label.append(node('span', copy.yourRank), node('small', detectives[ownAvatar].name));
    personal.append(portrait(ownAvatar), label);
    if (value.me) {
      personal.append(node('strong', '#' + value.me.rank),
        node('span', value.me.score.toLocaleString(lang) + ' ' + copy.points.toLowerCase()));
    } else {
      personal.append(node('span', copy.unranked));
    }
    body.append(personal);
  }

  const sharedComments = new Map<string, string>();

  function showResult(result: NonNullable<InitResponse['session']['result']>, data: InitResponse, me: PlayerHubResponse) {
    title.textContent = copy.result;
    const outcome = node('strong', copy[result.outcome], 'hub-verdict');
    outcome.dataset.outcome = result.outcome;
    const names = new Map(data.case.suspects.map(suspect => [suspect.id, suspect.name]));
    const culprit = result.reveal.culpritIds.map(id => names.get(id)).filter(Boolean).join(', ');
    body.replaceChildren(outcome,
      stats([[copy.points, result.score], [copy.streak, me.streak]]));

    const solution = node('section', undefined, 'case-solution');
    solution.append(node('h3', copy.solution));
    if (culprit) solution.append(node('p', culprit, 'solution-culprit'));
    const { room, slot } = result.reveal.method;
    solution.append(node('p', caseText({ key: 'case.reveal.method', params: { room, slot } })));
    for (const clue of result.reveal.clueLinks ?? []) {
      const evidence = node('div', undefined, 'solution-clue');
      const quote = node('blockquote', caseText(clue.testimony));
      const source = names.get(clue.suspectId);
      if (source) quote.append(node('cite', source));
      evidence.append(node('strong', caseText(clue.evidence)), node('p', caseText(clue.observation)), quote);
      solution.append(evidence);
    }
    for (const explanation of result.reveal.explanations) {
      if (explanation.key !== 'case.reveal.fake_evidence') continue;
      const kind = String(explanation.params?.evidence ?? '');
      const regularName = localCase('case.ev.' + kind + '.name', kind);
      const planted = localCase('case.' + (data.case.venue ?? 'radio') + '.ev.' + kind + '.name', regularName);
      solution.append(node('p', caseText({ ...explanation, params: { evidence: planted } }), 'solution-planted'));
    }

    const share = resultShare(data);
    body.append(solution, share, node('p', copy.next + ' · ' + nextDate(me.nextCaseAt), 'hub-note'));
    const links = node('div', undefined, 'hub-tabs');
    links.append(button(copy.calendar, () => open('calendar')), button(copy.ranks, () => open('ranks')));
    body.append(links);
  }

  function resultShare(data: InitResponse) {
    const date = data.case.date;
    const panel = node('div', undefined, 'case-share');
    const feedback = node('p', undefined, 'hub-note');
    feedback.setAttribute('role', 'status');
    const action = button(copy.shareReddit, async () => {
      if (action.getAttribute('aria-disabled') === 'true') return;
      action.setAttribute('aria-disabled', 'true');
      label.textContent = copy.sharing;
      feedback.textContent = '';
      try {
        const response = await api<ShareResponse>('share', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Case-Date': date }, body: '{}',
        });
        let commentUrl = '';
        try {
          const url = new URL(response.commentUrl, 'https://www.reddit.com');
          if (url.protocol === 'https:' && ['reddit.com', 'www.reddit.com'].includes(url.hostname) && url.pathname.startsWith('/r/')) {
            commentUrl = url.href;
          }
        } catch { /* A missing permalink still leaves a posted result. */ }
        sharedComments.set(date, response.commentUrl ? commentUrl : '');
        markShared(commentUrl, !response.commentUrl);
      } catch (error) {
        if (error instanceof ApiError && error.code === 'ALREADY_SHARED') {
          sharedComments.set(date, '');
          markShared('');
          return;
        }
        action.removeAttribute('aria-disabled');
        label.textContent = copy.shareReddit;
        feedback.textContent = error instanceof ApiError && error.code === 'CASE_EXPIRED' ? copy.expired : copy.shareError;
      }
    }, 'hub-button hub-primary case-guide-action');
    action.textContent = '';
    const label = node('span', copy.shareReddit);
    action.append(drawIcon('share'), label);
    panel.append(action, feedback);
    function markShared(url: string, demo = false) {
      action.setAttribute('aria-disabled', 'true');
      label.textContent = copy.shared;
      feedback.textContent = demo ? copy.sharedDemo : copy.sharedFeedback;
      if (url) panel.append(button(copy.viewComment, () => navigateTo(url)));
    }
    if (data.session.shared || sharedComments.has(date)) markShared(sharedComments.get(date) ?? '',
      location.hostname === '127.0.0.1' || location.hostname === 'localhost');
    return panel;
  }

  function localCase(key: string, fallback: string) {
    const table: Record<string, string> = lang === 'id' ? idCase : enCase;
    return table[key] ?? fallback;
  }

  function caseText(text: LocText) {
    return localCase(text.key, '').replace(/\{([\w.]+)\}/g, (_, key: string) => {
      const value = String(text.params?.[key] ?? '');
      return key === 'room' ? localCase('case.room.' + value, value) : value;
    });
  }

  function showAnalysis(data: InitResponse, ticket: number) {
    const { evidence, statements, maxCredibility } = data.session;
    const heard = [...statements];
    let credibility = data.session.credibility;
    let busy = false;
    const missing = evidence.length === 0 ? copy.analysisFind : heard.length === 0 ? copy.analysisAsk : '';
    if (missing) {
      body.replaceChildren(node('p', missing, 'case-guide-now'), returnButton(copy.backToCase));
      return;
    }

    const names = new Map(data.case.suspects.map(suspect => [suspect.id, suspect.name]));
    const form = node('form', undefined, 'analysis-board');
    const cards = node('div', undefined, 'analysis-cards');
    const counter = node('p', undefined, 'analysis-counter');
    const feedback = node('div', undefined, 'analysis-feedback');
    feedback.setAttribute('role', 'status');
    const submit = node('button', copy.challenge, 'hub-button hub-primary case-guide-action');
    submit.type = 'submit';
    submit.prepend(drawIcon('analysis'));
    const accuse = button(copy.accuse, () => {
      open('accuse');
      close.focus();
    }, 'hub-button case-guide-action');
    accuse.prepend(drawIcon('accuse'));
    const actions = node('div', undefined, 'case-accuse-actions');
    actions.append(submit, accuse);

    function column(title: string, icon: 'search' | 'interview', placeholder: string) {
      const card = node('section', undefined, 'analysis-card');
      const heading = node('h3', title);
      heading.prepend(drawIcon(icon));
      const label = node('label');
      const picker = node('select');
      picker.setAttribute('aria-label', placeholder);
      const blank = node('option', placeholder);
      blank.value = '';
      picker.append(blank);
      label.append(picker);
      const preview = node('p', undefined, 'analysis-preview');
      card.append(heading, label, preview);
      cards.append(card);
      return { picker, preview };
    }

    const exhibit = column(copy.analysisEvidence, 'search', copy.chooseEvidence);
    for (const item of evidence) {
      const option = node('option', caseText(item.name));
      option.value = item.id;
      exhibit.picker.append(option);
    }
    const claim = column(copy.analysisClaim, 'interview', copy.chooseClaim);
    function addClaim(statement: InitResponse['session']['statements'][number]) {
      const option = node('option', (names.get(statement.suspectId) ?? '') + ' · ' + caseText(statement.text));
      option.value = statement.id;
      claim.picker.append(option);
    }
    heard.forEach(addClaim);

    function updateBoard() {
      const picked = evidence.find(item => item.id === exhibit.picker.value);
      const statement = heard.find(item => item.id === claim.picker.value);
      exhibit.preview.textContent = picked ? caseText(picked.foundText) : '';
      claim.preview.textContent = statement ? caseText(statement.text) : '';
      counter.textContent = copy.analysisCredibility + ' ' + credibility + '/' + maxCredibility;
      submit.disabled = busy || !picked || !statement || statement.refuted || credibility === 0;
      claim.picker.disabled = exhibit.picker.disabled = accuse.disabled = busy;
      if (credibility === 0) counter.textContent += ' · ' + copy.analysisSpent;
      else if (statement?.refuted) counter.textContent += ' · ' + copy.analysisRefuted;
    }

    form.addEventListener('change', () => {
      feedback.replaceChildren();
      updateBoard();
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const statement = heard.find(item => item.id === claim.picker.value);
      if (!statement) return;
      busy = true;
      feedback.replaceChildren();
      updateBoard();
      try {
        const result = await api<RefuteResponse>('refute', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Case-Date': data.case.date },
          body: JSON.stringify({ statementId: statement.id, evidenceId: exhibit.picker.value }),
        });
        refreshScene?.();
        if (ticket !== requestId) return;
        credibility = result.credibility;
        statement.refuted = result.correct;
        feedback.dataset.correct = String(result.correct);
        feedback.append(node('strong', caseText(result.feedback)));
        if (result.newStatement && !heard.some(item => item.id === result.newStatement?.id)) {
          heard.push(result.newStatement);
          addClaim(result.newStatement);
          feedback.append(node('p', caseText(result.newStatement.text)));
        }
      } catch (error) {
        if (ticket !== requestId) return;
        const code = error instanceof ApiError ? error.code : '';
        if (code === 'CASE_EXPIRED') simple(copy.expired);
        else if (['ALREADY_REFUTED', 'NO_CREDIBILITY', 'CASE_ALREADY_FINISHED'].includes(code ?? '')) void render();
        else feedback.append(node('p', copy.unavailable));
      } finally {
        busy = false;
        if (ticket === requestId) updateBoard();
      }
    });
    updateBoard();
    form.append(cards, counter, actions, feedback);
    body.replaceChildren(form);
  }

  function nextMove(data: InitResponse) {
    const { case: current, session } = data;
    if (session.inspectedObjectIds.length < current.sceneObjects.length) return copy.findFirst;
    if (session.askedSuspectIds.length < current.suspects.length) return copy.askNext;
    return copy.compareNext;
  }

  function returnButton(label: string) {
    const control = button(label, () => dialog.close(), 'hub-button case-guide-action');
    control.prepend(drawIcon('back'));
    return control;
  }

  function showGuide(data?: InitResponse) {
    const steps = node('ol', undefined, 'case-guide-steps');
    for (const [icon, label, hint] of [
      ['search', copy.guideSearch, copy.guideSearchText],
      ['interview', copy.guideInterview, copy.guideInterviewText],
      ['accuse', copy.accuse, copy.guideAccuse],
    ] as const) {
      const item = node('li');
      const description = node('div');
      description.append(node('h3', label), node('p', hint));
      item.append(drawIcon(icon), description);
      steps.append(item);
    }
    body.replaceChildren();
    if (data && !data.session.done) {
      const summary = node('section', undefined, 'case-guide-now');
      const { brief, title: caseTitle } = data.case.theme;
      const briefing = caseText(brief);
      summary.append(node('h3', localCase(caseTitle.key, copy.daily)), node('p', briefing),
        node('p', localCase(data.case.twist.description.key, '')), node('strong', nextMove(data)),
        node('p', copy.guideSearch + ' ' + data.session.inspectedObjectIds.length + '/' + data.case.sceneObjects.length
          + ' · ' + copy.guideInterview + ' ' + data.session.askedSuspectIds.length + '/' + data.case.suspects.length));
      body.append(summary);
    }
    const back = returnButton(data ? copy.backToCase : copy.backToMenu);
    if (!data) {
      body.append(steps, back);
      return;
    }
    const actions = node('div', undefined, 'case-accuse-actions');
    actions.append(back);
    if (!data.session.done && !data.case.twist.timeAttack) {
      const replay = button(copy.replayTour, requestInvestigationTour, 'hub-button case-guide-action');
      replay.prepend(drawIcon('guide'));
      actions.append(replay);
    }
    if (!data.session.done && nextMove(data) === copy.compareNext) {
      const accuse = button(copy.accuse, () => {
        open('accuse');
        close.focus();
      }, 'hub-button hub-primary case-guide-action');
      accuse.prepend(drawIcon('accuse'));
      actions.append(accuse);
    }
    body.append(actions, steps);
  }

  function showAccusation(data: InitResponse, ticket: number) {
    const form = node('form', undefined, 'hub-accuse');
    const suspects = node('fieldset', undefined, 'hub-suspects');
    const required = data.case.twist.culpritCount;
    suspects.append(node('legend', required === 1 ? copy.pickOne : copy.chooseSuspects + ' · ' + required));
    for (const suspect of data.case.suspects) {
      const item = node('label');
      const checkbox = node('input');
      checkbox.type = required === 1 ? 'radio' : 'checkbox';
      checkbox.name = 'suspect';
      checkbox.value = suspect.id;
      item.append(checkbox, node('span', suspect.name));
      suspects.append(item);
    }
    const method = node('fieldset', undefined, 'hub-method');
    method.append(node('legend', copy.method));
    const options = (titleText: string, values: { id: string; name: string }[]) => {
      const label = node('label', titleText);
      const select = node('select');
      const blank = node('option', copy.optional);
      blank.value = '';
      select.append(blank);
      for (const value of values) {
        const option = node('option', value.name);
        option.value = value.id;
        select.append(option);
      }
      label.append(select);
      return { label, select };
    };
    const room = options(copy.room, data.case.rooms.map(item => ({ id: item.id, name: localCase(item.name.key, item.id) })));
    const time = options(copy.time, data.case.slots.map(slot => ({ id: slot, name: slot })));
    const evidence = options(copy.evidence, data.session.evidence.map(item => ({ id: item.id, name: localCase(item.name.key, item.kind) })));
    method.append(room.label, time.label);
    const submit = node('button', copy.submit, 'hub-button hub-primary');
    submit.type = 'submit';
    const message = node('p', copy.tries + ' · ' + data.session.triesLeft, 'hub-note');
    const feedback = node('p', levelError ? copy.wrong : '', 'hub-error');
    feedback.setAttribute('role', 'status');
    levelError = false;
    const guidance = node('div', undefined, 'case-guide-now');
    guidance.append(node('strong', nextMove(data)), message);
    const extras = node('details', undefined, 'case-extras');
    extras.append(node('summary', copy.perfectDetails), method);
    if (data.session.evidence.length) extras.append(evidence.label);
    const actions = node('div', undefined, 'case-accuse-actions');
    actions.append(returnButton(copy.backToCase), submit);
    form.append(guidance, suspects, extras, feedback, actions);
    if (data.session.evidence.length && data.session.statements.length) {
      const review = button(copy.analysis, () => { open('analysis'); close.focus(); }, 'hub-button case-guide-action');
      review.prepend(drawIcon('analysis'));
      form.insertBefore(review, suspects);
    }
    body.replaceChildren(form);
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (busy) return;
      const culpritIds = new FormData(form).getAll('suspect') as string[];
      if (culpritIds.length !== data.case.twist.culpritCount) { feedback.textContent = copy.count; return; }
      if (Boolean(room.select.value) !== Boolean(time.select.value)) { feedback.textContent = copy.incomplete; return; }
      const payload: AccuseRequest = {
        culpritIds,
        method: room.select.value && time.select.value ? { room: room.select.value, slot: time.select.value } as AccuseRequest['method'] : null,
        keyEvidenceId: evidence.select.value || null,
      };
      busy = true;
      submit.disabled = true;
      feedback.textContent = '';
      try {
        const result = await api<AccuseResponse>('accuse', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Case-Date': data.case.date },
          body: JSON.stringify(payload),
        });
        if (ticket !== requestId) return;
        levelError = !result.correct && result.result === null;
        await render();
      } catch (error) {
        if (ticket !== requestId) return;
        const code = error instanceof ApiError ? error.code : '';
        if (code === 'CASE_ALREADY_FINISHED') return void render();
        feedback.textContent = code === 'DUPLICATE_ACCUSATION' ? copy.duplicate : code === 'CASE_EXPIRED' ? copy.expired : copy.unavailable;
      } finally {
        busy = false;
        submit.disabled = false;
      }
    });
  }

  let lastStatusRequest = 0;
  async function sync() {
    const ticket = ++lastStatusRequest;
    const me = await player();
    if (ticket !== lastStatusRequest) return me;
    if (mode === 'game') playingDate ??= me.today;
    const latest = me.calendar.at(-1)?.status;
    if (mode === 'game' && !resultShown && latest && completed(latest) && !dialog.open) {
      resultShown = true;
      open('accuse', menuButtons.get('accuse'));
    }
    return me;
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !dialog.open) void sync().catch(() => {});
  });
  return sync().catch(() => undefined);
}

import './investigation-tour.css';

const seenKey = 'caseclosed.investigation-tour.v1';
const replayKey = seenKey + '.replay';

const copy = {
  en: {
    steps: [
      ['Start with the search list', 'These are the objects to look for. Tap a name for a clue, or use Hint to show its location.'],
      ['Inspect the crime scene', 'Tap the object itself to inspect it. Drag sideways to see more of the room.'],
      ['Review your evidence', 'Open Evidence to see what you found. Some objects are ordinary, and some cases have planted evidence.'],
      ['Interview the suspects', 'Open Interviews, pick a suspect, and ask what they remember. Use evidence to challenge a conflicting claim.'],
      ['Connect a clue to a claim', 'Open Analysis to compare evidence and testimony side by side. Challenge only when a clue contradicts the claim.'],
      ['Make an accusation', 'Once the clues point to someone, open Accuse. You have a limited number of attempts.'],
    ],
    skip: 'Skip tour', back: 'Back', next: 'Next', done: 'Start investigating',
  },
  id: {
    steps: [
      ['Mulai dari daftar benda', 'Cari benda yang ada di daftar. Ketuk namanya untuk membaca petunjuk, atau pakai Bantuan untuk melihat letaknya.'],
      ['Periksa tempat kejadian', 'Ketuk bendanya langsung untuk memeriksa. Geser ke samping untuk melihat bagian ruangan lainnya.'],
      ['Baca barang bukti', 'Buka Bukti untuk melihat temuanmu. Sebagian benda cuma benda biasa, dan beberapa kasus punya bukti palsu.'],
      ['Tanyai tersangka', 'Buka Interogasi, pilih tersangka, lalu tanyakan kesaksiannya. Pakai bukti untuk membantah klaim yang bertentangan.'],
      ['Hubungkan bukti dan kesaksian', 'Buka Analisis untuk membandingkan bukti dan kesaksian. Bantah kalau buktinya bertentangan dengan klaim.'],
      ['Ajukan tuduhan', 'Kalau bukti sudah mengarah ke seseorang, buka Tuduh. Kesempatan menuduh terbatas.'],
    ],
    skip: 'Lewati tur', back: 'Kembali', next: 'Lanjut', done: 'Mulai menyelidiki',
  },
} as const;

export function requestInvestigationTour() {
  // Reopen the scene before pointing at its tools, even if the interview booth is open.
  location.hash = replayKey;
  location.reload();
}

export function takeTourReplayRequest() {
  if (location.hash !== '#' + replayKey) return false;
  const url = new URL(location.href);
  url.hash = '';
  history.replaceState(history.state, '', url);
  return true;
}

export function hasSeenInvestigationTour() {
  try { return localStorage.getItem(seenKey) === '1'; }
  catch { return false; }
}

// Coordinates match CrimeSceneLayout.cs, CrimeSceneDesk.cs and StudioInterview.cs.
function sceneTargets(canvas: HTMLCanvasElement) {
  const { left, top, width, height } = canvas.getBoundingClientRect();
  const side = width >= 480 && width > height * 1.18;
  const roomHeight = Math.max(100, height - 98 - (side ? 0 : 142));
  const deskWidth = side ? Math.min(360, Math.max(246, width * .28)) : width;
  const viewWidth = side ? Math.min(width - deskWidth, roomHeight * 1.5) : width;
  const panelWidth = side ? viewWidth + deskWidth : width;
  const x = left + (width - panelWidth) / 2;
  const deskX = x + (side ? viewWidth : 0);
  const deskY = top + (side ? 56 : height - 142);
  const tabWidth = (deskWidth - 72) / 2;
  return [
    new DOMRect(deskX, deskY + 46, deskWidth, side ? Math.min(156, height - 102) : 96),
    new DOMRect(x + viewWidth * .19, top + 56 + roomHeight * .36, viewWidth * .62, roomHeight * .55),
    new DOMRect(deskX + tabWidth, deskY, tabWidth, 46),
    new DOMRect(x + panelWidth - 138, top + 6, 126, 44),
    document.querySelector('.game-host [data-menu="analysis"]')?.getBoundingClientRect(),
    document.querySelector('.game-host [data-menu="accuse"]')?.getBoundingClientRect(),
  ];
}

export function openInvestigationTour(canvas: HTMLCanvasElement, lang: 'id' | 'en') {
  if (document.querySelector('dialog[open]')) return;
  const text = copy[lang];
  const tour = document.createElement('dialog');
  tour.className = 'investigation-tour';
  tour.setAttribute('aria-labelledby', 'tour-heading');
  tour.setAttribute('aria-describedby', 'tour-instruction');
  tour.innerHTML = `
    <div class="tour-spotlight" aria-hidden="true"></div>
    <section class="tour-card">
      <div class="tour-heading"><h2 id="tour-heading" tabindex="-1"></h2><span class="tour-count"></span></div>
      <p id="tour-instruction"></p>
      <div class="tour-actions">
        <button type="button" class="tour-skip"></button>
        <div class="tour-nav"><button type="button" class="tour-back"></button><button type="button" class="tour-next"></button></div>
      </div>
    </section>
  `;
  const spotlight = tour.querySelector<HTMLElement>('.tour-spotlight')!;
  const card = tour.querySelector<HTMLElement>('.tour-card')!;
  const heading = tour.querySelector<HTMLElement>('#tour-heading')!;
  const instruction = tour.querySelector<HTMLElement>('#tour-instruction')!;
  const count = tour.querySelector<HTMLElement>('.tour-count')!;
  const skip = tour.querySelector<HTMLButtonElement>('.tour-skip')!;
  const back = tour.querySelector<HTMLButtonElement>('.tour-back')!;
  const next = tour.querySelector<HTMLButtonElement>('.tour-next')!;
  let step = 0;

  function place() {
    const region = sceneTargets(canvas)[step] ?? canvas.getBoundingClientRect();
    const gap = 11;
    const left = Math.max(4, region.left - 3);
    const top = Math.max(4, region.top - 3);
    const right = Math.min(innerWidth - 4, region.right + 3);
    const bottom = Math.min(innerHeight - 4, region.bottom + 3);
    Object.assign(spotlight.style, { left: left + 'px', top: top + 'px', width: (right - left) + 'px', height: (bottom - top) + 'px' });
    const putBelow = innerHeight - bottom >= card.offsetHeight + 2 * gap || top < card.offsetHeight + 2 * gap;
    const y = putBelow ? bottom + gap : top - gap - card.offsetHeight;
    const x = (left + right - card.offsetWidth) / 2;
    card.style.left = Math.max(gap, Math.min(x, innerWidth - card.offsetWidth - gap)) + 'px';
    card.style.top = Math.max(gap, Math.min(y, innerHeight - card.offsetHeight - gap)) + 'px';
  }

  function showStep() {
    const [title, body] = text.steps[step] ?? text.steps[0];
    heading.textContent = title;
    instruction.textContent = body;
    count.textContent = (step + 1) + ' / ' + text.steps.length;
    back.hidden = step === 0;
    next.textContent = step === text.steps.length - 1 ? text.done : text.next;
    place();
    heading.focus({ preventScroll: true });
  }

  skip.textContent = text.skip;
  back.textContent = text.back;
  skip.onclick = () => tour.close();
  back.onclick = () => { step--; showStep(); };
  next.onclick = () => {
    if (step === text.steps.length - 1) tour.close();
    else { step++; showStep(); }
  };
  tour.addEventListener('keydown', event => event.stopPropagation());
  const resize = new ResizeObserver(place);
  tour.addEventListener('close', () => {
    resize.disconnect();
    window.removeEventListener('resize', place);
    tour.remove();
    try { localStorage.setItem(seenKey, '1'); } catch { /* Tour still closes without storage. */ }
    canvas.focus({ preventScroll: true });
  }, { once: true });
  document.body.append(tour);
  tour.showModal();
  window.addEventListener('resize', place);
  resize.observe(canvas);
  resize.observe(card);
  showStep();
}

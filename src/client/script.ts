import { mountPlayerMenu } from './player-menu';
import { hasSeenInvestigationTour, openInvestigationTour, takeTourReplayRequest } from './investigation-tour';

type UnityInstance = { SendMessage: (object: string, method: string) => void };

type UnityConfig = {
  arguments: string[];
  dataUrl: string;
  frameworkUrl: string;
  codeUrl: string;
  streamingAssetsUrl: string;
  devicePixelRatio: number;
  companyName: string;
  productName: string;
  productVersion: string;
  showBanner: (message: string, type: string) => void;
};

declare function createUnityInstance(
  canvas: HTMLCanvasElement,
  config: UnityConfig,
  onProgress: (progress: number) => void,
): Promise<UnityInstance>;

const canvas = document.querySelector<HTMLCanvasElement>('#game');
const loading = document.querySelector<HTMLElement>('#loading');
const status = document.querySelector<HTMLElement>('#status');
const progress = document.querySelector<HTMLProgressElement>('#progress');
const retry = document.querySelector<HTMLButtonElement>('#retry');

if (!canvas || !loading || !status || !progress || !retry) {
  throw new Error('CaseClosed WebGL host markup is incomplete.');
}

const isIndonesian = navigator.language.startsWith('id');
const loadingText = isIndonesian ? 'Memuat' : 'Loading';
status.textContent = loadingText + '\u2026';
loading.setAttribute('aria-label', loadingText + ' CaseClosed');
progress.setAttribute('aria-label', loadingText + ' CaseClosed');
retry.textContent = isIndonesian ? 'Coba lagi' : 'Try again';

let unity: UnityInstance | undefined;
const profileReady = mountPlayerMenu(document.querySelector<HTMLElement>('#player-slot')!, 'game',
  () => unity?.SendMessage('Crime scene', 'OpenCase'));
const replayTour = takeTourReplayRequest();

function whenSceneOpens(): Promise<boolean> {
  return new Promise(resolve => {
    const observer = new PerformanceObserver(list => {
      for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
        if (entry.name !== new URL('/api/init', location.href).href) continue;
        if (entry.responseStatus && entry.responseStatus !== 200) continue;
        observer.disconnect();
        window.clearTimeout(timeout);
        // Let Unity apply the response and paint the scene before measuring it.
        window.setTimeout(() => resolve(true), 240);
        break;
      }
    });
    const timeout = window.setTimeout(() => { observer.disconnect(); resolve(false); }, 5000);
    observer.observe({ type: 'resource', buffered: true });
  });
}

async function startTour(canvas: HTMLCanvasElement) {
  if (!replayTour && hasSeenInvestigationTour()) return;
  const player = await profileReady;
  if (!player || new Date(player.today + 'T00:00:00Z').getUTCDay() === 6) return;
  const status = player.calendar.at(-1)?.status;
  if ((status === 'UNPLAYED' || status === 'IN_PROGRESS') && await whenSceneOpens()) {
    openInvestigationTour(canvas, player.lang);
  }
}

const buildUrl = './Build';
let failed = false;

const showLoadError = () => {
  failed = true;
  loading.dataset.failed = '';
  status.textContent = isIndonesian ? 'Game gagal dimuat.' : 'Could not load the game.';
  progress.hidden = true;
  retry.hidden = false;
};

const config: UnityConfig = {
  arguments: [],
  dataUrl: `${buildUrl}/CaseClosed.data.unityweb`,
  frameworkUrl: `${buildUrl}/CaseClosed.framework.js`,
  codeUrl: `${buildUrl}/CaseClosed.wasm.unityweb`,
  streamingAssetsUrl: buildUrl,
  devicePixelRatio: 1,
  companyName: 'CaseClosed',
  productName: 'CaseClosed',
  productVersion: '0.1.0',
  showBanner(message, type) {
    if (type === 'error') {
      console.error(message);
      if (!loading.hidden) showLoadError();
    }
    if (type === 'warning') console.warn(message);
  },
};

function loadScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    // Reddit's starter loader loads the framework from its URL under Devvit's CSP.
    script.src = `${buildUrl}/CaseClosed.loader.js`;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error('Could not download the Unity loader.'));
    };
    document.body.append(script);
  });
}

retry.addEventListener('click', () => location.reload());

try {
  await loadScript();
  unity = await createUnityInstance(canvas, config, (value) => { progress.value = value; });
  if (!failed) {
    canvas.inert = false;
    loading.hidden = true;
    void startTour(canvas);
  }
} catch (error) {
  console.error(error);
  showLoadError();
}

export {};

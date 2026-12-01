type UnityBannerType = 'error' | 'warning' | 'info';

type UnityConfig = {
  arguments: string[];
  dataUrl: string;
  frameworkUrl: string;
  codeUrl: string;
  streamingAssetsUrl: string;
  companyName: string;
  productName: string;
  productVersion: string;
  showBanner: (msg: string, type: UnityBannerType) => void;
  matchWebGLToCanvasSize?: boolean;
  autoSyncPersistentDataPath?: boolean;
  devicePixelRatio?: number;
};

type UnityInstance = {
  SetFullscreen: (fullscreen: number) => void;
  SendMessage: (objectName: string, methodName: string, value?: string | number) => void;
  Quit: () => Promise<void>;
};

declare function createUnityInstance(
  canvas: HTMLCanvasElement,
  config: UnityConfig,
  onProgress?: (progress: number) => void
): Promise<UnityInstance>;

const canvas = document.querySelector<HTMLCanvasElement>('#unity-canvas');

if (!canvas) {
  throw new Error('Unity canvas element not found');
}

function unityShowBanner(msg: string, type: UnityBannerType): void {
  const warningBanner = document.querySelector<HTMLElement>('#unity-warning');
  if (!warningBanner) {
    console.error('Warning banner element not found:', msg);
    return;
  }

  const updateBannerVisibility = (): void => {
    warningBanner.style.display = warningBanner.children.length > 0 ? 'block' : 'none';
  };

  const div = document.createElement('div');
  div.textContent = msg;
  div.style.padding = '8px 12px';
  div.style.marginBottom = '6px';
  div.style.borderRadius = '6px';

  if (type === 'error') {
    div.style.background = '#991b1b';
    div.style.color = '#ffffff';
  } else if (type === 'warning') {
    div.style.background = '#a16207';
    div.style.color = '#ffffff';
  } else {
    div.style.background = '#292524';
    div.style.color = '#f4efe6';
  }

  warningBanner.appendChild(div);
  updateBannerVisibility();

  if (type !== 'error') {
    window.setTimeout(() => {
      if (div.parentElement === warningBanner) {
        warningBanner.removeChild(div);
        updateBannerVisibility();
      }
    }, 5000);
  }
}

const buildUrl = 'Build';
const loaderUrl = `${buildUrl}/CaseClosed.loader.js`;

const config: UnityConfig = {
  arguments: [],
  dataUrl: `${buildUrl}/CaseClosed.data.unityweb`,
  frameworkUrl: `${buildUrl}/CaseClosed.framework.js`,
  codeUrl: `${buildUrl}/CaseClosed.wasm.unityweb`,
  streamingAssetsUrl: 'StreamingAssets',
  companyName: 'CaseClosed',
  productName: 'CaseClosed',
  productVersion: '0.1.0',
  showBanner: unityShowBanner,
};

const loadingBar = document.querySelector<HTMLElement>('#unity-loading-bar');
const progressBarFull = document.querySelector<HTMLElement>('#unity-progress-bar-full');

if (loadingBar) {
  loadingBar.style.display = 'flex';
}

const script = document.createElement('script');
script.src = loaderUrl;
script.onload = () => {
  createUnityInstance(canvas, config, (progress: number) => {
    if (progressBarFull) {
      progressBarFull.style.width = `${Math.round(progress * 100)}%`;
    }
  })
    .then(() => {
      if (loadingBar) {
        loadingBar.style.display = 'none';
      }
    })
    .catch((err: unknown) => {
      unityShowBanner(String(err), 'error');
    });
};

script.onerror = () => {
  if (loadingBar) {
    loadingBar.style.display = 'none';
  }
  unityShowBanner(
    'Unity WebGL build not found in src/client/public/Build/. Export the Unity project to play.',
    'info'
  );
};

document.body.appendChild(script);

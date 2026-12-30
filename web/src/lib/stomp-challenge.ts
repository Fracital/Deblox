// In-tab interactive Roblox verification challenge host powered by Deblox's Stomp runtime (/assets/rt/).
// Never solves, clicks through, or bypasses any CAPTCHA; renders the real challenge inside the tab so
// the user completes it directly.

import { resolveWispRelayUrl } from './deblox-config';
import type { RobloxChallengeMetadata } from './roblox-upstream-auth';

export const ROBLOX_LOGIN_ARKOSE_KEY = '476068BF-9607-4799-B53D-966BE98E2B81';
const ARKOSE_API_URL = 'https://roblox-api.arkoselabs.com/v2/';
const ROBLOX_LOGIN_URL = 'https://www.roblox.com/login';
const TRANSPARENT_DOMAINS = ['roblox.com', 'rbxcdn.com', 'arkoselabs.com', 'funcaptcha.com'];

export interface StompChallengeCompletePayload {
  captchaToken: string;
  unifiedCaptchaId: string;
}

export interface MountStompChallengeOptions {
  challengeId?: string;
  challengeType?: string;
  challengeMetadata?: RobloxChallengeMetadata | null;
  relayUrl?: string;
  onStatus?: (message: string) => void;
  onComplete?: (payload: StompChallengeCompletePayload) => void;
  onError?: (error: string) => void;
}

export interface MountedStompChallenge {
  mode: 'arkose' | 'roblox-login';
  targetUrl: string;
  destroy(): void;
}

let sharedLoaderPromise: Promise<any> | null = null;
let sharedLoaderRelay = '';

function getStompChallengeLoader(wispUrl: string): Promise<any> {
  const relay = (wispUrl || resolveWispRelayUrl()).trim();
  if (sharedLoaderPromise && sharedLoaderRelay === relay) {
    return sharedLoaderPromise;
  }
  sharedLoaderRelay = relay;
  const rtBase = '/assets/rt';
  const dynImport = (u: string) => import(/* @vite-ignore */ u);
  sharedLoaderPromise = Promise.all([dynImport(`${rtBase}/c.mjs`), dynImport(`${rtBase}/d.mjs`)])
    .then(([ctrlMod, directMod]) => {
      const createDirectTransport = ctrlMod.createDirectTransport;
      const createDirectLoader = directMod.createDirectLoader;
      if (typeof createDirectTransport !== 'function' || typeof createDirectLoader !== 'function') {
        throw new Error('Stomp direct loader unavailable at /assets/rt/.');
      }
      return createDirectTransport({
        worker: `${rtBase}/tw.js`,
        transport: {
          module: `${rtBase}/hw.mjs`,
          options: [{ wisp: relay }],
          webTransport: true,
          transparentDomains: TRANSPARENT_DOMAINS,
        },
      }).then((transport: any) =>
        createDirectLoader({
          transport,
          wasm: `${rtBase}/core.wasm`,
          obfuscateDom: false,
          frameBridge: '__rbxChallengeBridge',
          onOpen: (url: string) => {
            try {
              window.open(url, '_blank', 'noopener');
            } catch {
              // ignore popup block
            }
          },
        }),
      );
    })
    .catch((err) => {
      if (sharedLoaderRelay === relay) {
        sharedLoaderPromise = null;
        sharedLoaderRelay = '';
      }
      throw err;
    });
  return sharedLoaderPromise;
}

function buildArkoseHtml(publicKey: string, dataExchangeBlob: string): string {
  const safeKey = JSON.stringify(publicKey);
  const safeBlob = JSON.stringify(dataExchangeBlob);
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <style>
    html, body {
      margin: 0;
      padding: 0;
      min-height: 380px;
      background: #121215;
      color: #f7f7f8;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    #fc-host {
      width: 100%;
      min-height: 360px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    #fc-status {
      padding: 16px;
      font-size: 13px;
      color: #bdbec2;
      text-align: center;
    }
  </style>
</head>
<body>
  <div id="fc-host"><div id="fc-status">Loading Roblox verification challenge via Stomp...</div></div>
  <script>
    window.__rbxSetupEnforcement = function(enforcement) {
      var status = document.getElementById('fc-status');
      enforcement.setConfig({
        selector: '#fc-host',
        mode: 'inline',
        data: { blob: ${safeBlob} },
        onReady: function() {
          if (status) status.style.display = 'none';
          try {
            window.parent.postMessage({ source: 'deblox-stomp-challenge', type: 'ready' }, '*');
          } catch (e) {}
        },
        onCompleted: function(response) {
          var token = response && typeof response.token === 'string' ? response.token : '';
          try {
            window.parent.postMessage({ source: 'deblox-stomp-challenge', type: 'complete', token: token }, '*');
          } catch (e) {}
        },
        onError: function(err) {
          var msg = (err && err.error && err.error.message) || 'Verification challenge error.';
          if (status) { status.style.display = 'block'; status.textContent = msg; }
          try {
            window.parent.postMessage({ source: 'deblox-stomp-challenge', type: 'error', error: msg }, '*');
          } catch (e) {}
        }
      });
    };
  </script>
  <script src="${ARKOSE_API_URL}${encodeURIComponent(publicKey)}/api.js" data-callback="__rbxSetupEnforcement" async defer></script>
</body>
</html>`;
}

export function mountStompChallenge(
  containerEl: HTMLElement,
  opts: MountStompChallengeOptions,
): MountedStompChallenge {
  const meta = opts.challengeMetadata ?? null;
  const blob = typeof meta?.dataExchangeBlob === 'string' ? meta.dataExchangeBlob.trim() : '';
  const unifiedCaptchaId =
    typeof meta?.unifiedCaptchaId === 'string' ? meta.unifiedCaptchaId.trim() : '';
  const isArkose = opts.challengeType === 'captcha' && Boolean(blob) && Boolean(unifiedCaptchaId);
  const mode: 'arkose' | 'roblox-login' = isArkose ? 'arkose' : 'roblox-login';
  const targetUrl = isArkose
    ? `https://roblox-api.arkoselabs.com/fc/gc/?public_key=${encodeURIComponent(ROBLOX_LOGIN_ARKOSE_KEY)}`
    : ROBLOX_LOGIN_URL;

  containerEl.innerHTML = '';
  const hostEl = document.createElement('div');
  hostEl.style.cssText =
    'display:block;width:100%;min-height:400px;border-radius:8px;overflow:hidden;background:#121215;';
  containerEl.appendChild(hostEl);

  let destroyed = false;

  const onMessage = (ev: MessageEvent) => {
    if (destroyed) return;
    const data = ev.data;
    if (!data || typeof data !== 'object') return;
    if (data.source === 'deblox-stomp-challenge') {
      if (data.type === 'ready') {
        opts.onStatus?.('Complete the verification challenge below to continue signing in.');
      } else if (data.type === 'complete' && typeof data.token === 'string' && data.token) {
        opts.onStatus?.('Verification completed. Retrying login...');
        opts.onComplete?.({ captchaToken: data.token, unifiedCaptchaId });
      } else if (data.type === 'error') {
        opts.onError?.(typeof data.error === 'string' ? data.error : 'Verification challenge error.');
      }
      return;
    }
    if (typeof data.eventId === 'string' && data.eventId === 'challenge-complete') {
      const payload = data.payload as Record<string, unknown> | undefined;
      const token =
        (payload && typeof payload.sessionToken === 'string' && payload.sessionToken) ||
        (payload && typeof payload.token === 'string' && payload.token) ||
        '';
      if (token) {
        opts.onStatus?.('Verification completed. Retrying login...');
        opts.onComplete?.({ captchaToken: token, unifiedCaptchaId });
      }
    }
  };

  window.addEventListener('message', onMessage);
  opts.onStatus?.(
    isArkose
      ? 'Loading interactive Roblox verification challenge via Stomp...'
      : 'Loading Roblox login verification in this tab via Stomp...',
  );

  const relayUrl = opts.relayUrl || resolveWispRelayUrl();
  getStompChallengeLoader(relayUrl)
    .then((loader) => {
      if (destroyed) return;
      if (isArkose) {
        return loader.mountShadow(hostEl, targetUrl, {
          html: buildArkoseHtml(ROBLOX_LOGIN_ARKOSE_KEY, blob),
          preload: true,
          workerUrl: '/assets/rt/vd.js',
        });
      }
      return loader.mountShadow(hostEl, targetUrl, {
        preload: true,
        workerUrl: '/assets/rt/vd.js',
      });
    })
    .then(() => {
      if (!destroyed) {
        opts.onStatus?.(
          isArkose
            ? 'Complete the verification challenge below to finish logging in.'
            : 'Complete verification inside the Roblox frame below, then click Retry Login.',
        );
      }
    })
    .catch((err) => {
      if (destroyed) return;
      const detail = err instanceof Error ? err.message : String(err);
      opts.onError?.(`Stomp challenge load failed: ${detail}`);
    });

  return {
    mode,
    targetUrl,
    destroy() {
      destroyed = true;
      window.removeEventListener('message', onMessage);
      hostEl.remove();
    },
  };
}

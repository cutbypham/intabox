import { BUILD_ID, EXTENSION_VERSION } from './constants.ts';
import type { CoreApi, CoreMethodName, RpcRequest, RpcResponse, StateChangeMessage, StateMutation } from './types.ts';

let coreReady = false;

function reloadStaleRuntimeOnce(): Promise<never> | null {
  if (typeof chrome === 'undefined' || !chrome.runtime?.reload) return null;
  try {
    const key = 'intabox_reloaded_build';
    if (typeof sessionStorage !== 'undefined') {
      if (sessionStorage.getItem(key) === BUILD_ID) {
        return null;
      }
      sessionStorage.setItem(key, BUILD_ID);
    }
  } catch {
    // Proceed with reload even if sessionStorage is unavailable
  }
  chrome.runtime.reload();
  return new Promise<never>(() => {});
}

async function ensureCoreReady(): Promise<void> {
  if (coreReady) return;

  const delays = [0, 50, 150, 500];
  for (let i = 0; i < delays.length; i++) {
    if (delays[i] > 0) {
      await new Promise(resolve => setTimeout(resolve, delays[i]));
    }
    try {
      const response = (await chrome.runtime.sendMessage({
        type: 'corePing',
        args: [],
        isCoreCall: true,
      } satisfies RpcRequest<'corePing'>)) as RpcResponse<{ pong: string; buildId?: string }> | undefined;

      if (response?.result?.pong !== EXTENSION_VERSION || response?.result?.buildId !== BUILD_ID) {
        const reloading = reloadStaleRuntimeOnce();
        if (reloading) return reloading;
        throw new Error('core version mismatch');
      }
      coreReady = true;
      return;
    } catch (err) {
      if (err instanceof Error && err.message === 'core version mismatch') {
        throw err;
      }
      if (i === delays.length - 1) {
        throw new Error('Cannot connect to Intabox background service worker', { cause: err });
      }
    }
  }
}

export async function callCore<K extends CoreMethodName>(
  method: K,
  ...args: Parameters<CoreApi[K]>
): Promise<Awaited<ReturnType<CoreApi[K]>>> {
  await ensureCoreReady();
  const payload: RpcRequest<K> = {
    type: method,
    args,
    isCoreCall: true,
  };
  const response = (await chrome.runtime.sendMessage(payload)) as RpcResponse<Awaited<ReturnType<CoreApi[K]>>> | null;
  if (!response) {
    throw new Error(`Empty RPC response for ${String(method)}`);
  }
  if (response.error) {
    if (response.error.startsWith('Unknown core method:')) {
      const reloading = reloadStaleRuntimeOnce();
      if (reloading) return reloading;
    }
    throw new Error(response.error);
  }
  return response.result as Awaited<ReturnType<CoreApi[K]>>;
}

export function onStateChange(handler: (mutation: StateMutation) => void): void {
  chrome.runtime.onMessage.addListener((message: StateChangeMessage) => {
    if (message?.type === 'stateChange' && message.mutation) {
      handler(message.mutation);
    }
  });
}

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { RequestInit, Response } from 'undici';
import { withSiteProxyRequestInit } from '../siteProxy.js';

type RequestContext = { signal: AbortSignal; operationId: string; failure?: Error };
const requestContext = new AsyncLocalStorage<RequestContext>();

export function throwIfPlatformRequestAborted(): void {
  requestContext.getStore()?.signal.throwIfAborted();
}

export function lastPlatformRequestFailure(): Error | undefined {
  return requestContext.getStore()?.failure;
}

export async function withPlatformRequestTimeout<T>(
  fn: () => Promise<T>, timeoutMs: number, timeoutMessage: string,
): Promise<T> {
  const controller = new AbortController();
  const parent = requestContext.getStore()?.signal;
  const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  const error = new Error(timeoutMessage);
  error.name = 'TimeoutError';
  const timer = setTimeout(() => controller.abort(error), timeoutMs);
  let onAbort: () => void = () => {};
  try {
    signal.throwIfAborted();
    const cancelled = new Promise<never>((_, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
    });
    return await requestContext.run({ signal, operationId: randomUUID() }, () => Promise.race([fn(), cancelled]));
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onAbort);
  }
}

// Read the body inside the operation deadline, including shield and Cookie retries.
export async function readPlatformResponse(url: string, options?: RequestInit): Promise<{ response: Response; text: string }> {
  const context = requestContext.getStore();
  context?.signal.throwIfAborted();
  const signal = context && options?.signal
    ? AbortSignal.any([context.signal, options.signal])
    : context?.signal ?? options?.signal;
  signal?.throwIfAborted();
  const started = Date.now();
  let response: Response | undefined;
  let failureCode: string | undefined;
  try {
    const { fetch } = await import('undici');
    const init = await withSiteProxyRequestInit(url, { ...options, signal });
    signal?.throwIfAborted();
    response = await fetch(url, init);
    const text = await response.text();
    if (context) {
      if (!response.ok) context.failure = new Error(`HTTP ${response.status}`);
      if (/^\s*<(?:!doctype|html|script)/i.test(text)) context.failure = new Error('shield challenge blocked request');
      try {
        const payload = JSON.parse(text);
        if (!response.ok || payload?.success === false || payload?.authenticated === false) {
          const message = payload?.message || payload?.error?.message || payload?.detail;
          if (typeof message === 'string') context.failure = new Error(message);
          else if (payload?.authenticated === false) context.failure = new Error('Session Token expired');
        }
      } catch {}
    }
    return { response, text };
  } catch (error) {
    const cause = (error as { cause?: { code?: string }; code?: string });
    failureCode = cause.cause?.code || cause.code || (signal?.aborted ? 'ABORTED' : 'NETWORK_ERROR');
    const failure = signal?.aborted ? signal.reason
      : new Error(`站点连接失败（${failureCode}），请检查站点地址、服务器网络或代理`, { cause: error });
    if (context) context.failure = failure;
    throw failure;
  } finally {
    if (context || failureCode || (response && !response.ok)) {
      const target = new URL(url);
      console.info('[platform-request]', JSON.stringify({
        operationId: context?.operationId,
        method: options?.method || 'GET', origin: target.origin, path: target.pathname,
        status: response?.status ?? null, elapsedMs: Date.now() - started, errorCode: failureCode,
      }));
    }
  }
}

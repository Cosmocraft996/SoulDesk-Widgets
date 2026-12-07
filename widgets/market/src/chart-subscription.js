const retryDelay = 2000;

export const QUOTE_FRESH_MS=10_000;

export function usableMarketQuote(quote,elapsedMs) {
  return quote?.quality==='fresh'&&Number.isFinite(quote.ageMs)&&quote.ageMs+elapsedMs<=QUOTE_FRESH_MS?quote:null;
}

export function maintainChartSubscription(subscribe, onError, onReady, retryTimeout=false) {
  let pending = false;
  let settled = false;
  let retryAt = 0;

  return async (now = Date.now()) => {
    if (pending || settled || now < retryAt) return;
    pending = true;
    try {
      await subscribe();
    } catch (error) {
      const message = error?.message ?? String(error);
      // 只有明确支持复用的宿主才安全重试迟到的订阅确认。
      if (message.startsWith('DATA_UNAVAILABLE:')||(retryTimeout&&message==='宿主请求超时')) retryAt = now + retryDelay;
      else settled = true;
      onError(error);
      return;
    } finally {
      pending = false;
    }
    settled = true;
    onReady();
  };
}

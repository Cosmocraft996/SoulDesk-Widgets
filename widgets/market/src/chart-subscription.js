const retryDelay = 2000;

export function usableChartQuote(quote,elapsedMs) {
  return quote?.quality==='fresh'&&Number.isFinite(quote.ageMs)&&quote.ageMs+elapsedMs<=10_000?quote:null;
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
      // 配套宿主会复用同一行情详情会话中已创建的相同订阅。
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

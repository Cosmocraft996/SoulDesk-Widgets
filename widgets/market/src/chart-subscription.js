const retryDelay = 2000;

export function maintainChartSubscription(subscribe, onError, onReady) {
  let pending = false;
  let settled = false;
  let retryAt = 0;

  return async (now = Date.now()) => {
    if (pending || settled || now < retryAt) return;
    pending = true;
    try {
      await subscribe();
    } catch (error) {
      // 宿主尚未确认标的时没有分配订阅，可以安全地再试。
      if ((error?.message ?? String(error)).startsWith('DATA_UNAVAILABLE:')) retryAt = now + retryDelay;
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

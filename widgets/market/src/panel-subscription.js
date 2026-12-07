import {maintainChartSubscription} from './chart-subscription.js';

export function createPanelSubscription(subscribe,onSnapshot,onError,retryTimeout) {
  let maintain, unsubscribe, pending=false;

  async function refresh(now) {
    if (!maintain||pending) return;
    const current=maintain;
    pending=true;
    try {
      await current(now);
    } finally {
      pending=false;
      if (current!==maintain) await refresh();
    }
  }

  function replace(keys,now) {
    const current=maintainChartSubscription(async()=>{
      if (unsubscribe) {
        const stop=unsubscribe;
        unsubscribe=undefined;
        try { await stop(); }
        catch(error) { if (current===maintain) onError(error); }
      }
      if (current!==maintain||!keys.length) return;
      unsubscribe=await subscribe(keys,snapshot=>{
        if (current===maintain) onSnapshot(snapshot);
      });
    },error=>{
      if (current===maintain) onError(error);
    },()=>{},retryTimeout);
    maintain=current;
    return refresh(now);
  }

  return {refresh,replace};
}

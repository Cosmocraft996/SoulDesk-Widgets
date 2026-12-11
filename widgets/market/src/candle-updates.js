export function createCandleUpdates(host,{read,apply,fail}) {
  let nextId=0, active=0, retry;

  function stop() {
    clearTimeout(retry);
    const previous=active;
    active=0;
    if (previous) void host.request('market.cancelCandles',previous).catch(()=>{});
  }

  async function wait() {
    if (active) return;
    const views=read();
    if (!views.length) return;
    const id=++nextId;
    active=id;
    let resume=0;
    try {
      const snapshots=await host.request('market.nextCandles',{id,views});
      if (active!==id) return;
      if (snapshots) apply(snapshots,views);
      else resume=1000;
    } catch (error) {
      if (active!==id) return;
      fail(error,views);
      resume=1000;
    } finally {
      if (active===id) {
        active=0;
        if (resume) retry=setTimeout(()=>void wait(),resume);
        else void wait();
      }
    }
  }

  return { stop, restart() { stop(); void wait(); } };
}

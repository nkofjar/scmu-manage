// In-memory ownership follows the actor workspace, not a mounted editor or row.
const sourceId = source => source?.id || source?.sessionId;
const cleanupEndpoint = '/journeys/manual-entry/staging/discard';
export function createShipmentDraftStore({createDraft, status, command, remember}) {
  let serial = 0;
  const generations = new Map();
  const nextGeneration = () => {
    const generation = ++serial;
    generations.set(generation,{sources:new Map(),claimed:new Set(),attempted:new Set()});
    return generation;
  };
  let state = {draft:createDraft(),selected:null,status,command,generation:nextGeneration()};
  const listeners = new Set();
  const track = (generation, sources) => {
    const ledger = generations.get(generation);
    for (const source of sources) {
      const id = sourceId(source);
      if (!id) continue;
      ledger.sources.set(id,{id,parent:source.splitSource?.sessionId || ledger.sources.get(id)?.parent || null});
      if (source.splitSource?.sessionId && !ledger.sources.has(source.splitSource.sessionId)) ledger.sources.set(source.splitSource.sessionId,{id:source.splitSource.sessionId,parent:null});
    }
  };
  const record = current => {
    track(current.generation,current.draft.bills.flatMap(row=>[row.blSource,row.packingSource]));
    const ledger = generations.get(current.generation);
    if (current.status.phase === 'edit' && !current.command) ledger.claimed.clear();
    for (const row of current.command?.bills || []) for (const id of [row.blSourceSessionId,row.packingSourceSessionId]) if (id) ledger.claimed.add(id);
    // A verified save retires the ownership ledger, never the server's sources.
    if (current.status.phase === 'saved') for (const id of ledger.sources.keys()) ledger.claimed.add(id);
  };
  const set = update => {
    const next = update(state);
    if (next === state) return;
    record(state); record(next);
    state = next; listeners.forEach(call=>call());
  };
  const clear = () => {
    record(state);remember(null);
    set(()=>({draft:createDraft(),selected:null,status:{phase:'edit'},command:null,generation:nextGeneration()}));
  };
  let cleanupQueue = Promise.resolve();
  const cleanup = (generation, ids, post) => {
    const result = cleanupQueue.then(()=>retire(generation,ids,post));
    cleanupQueue = result.catch(()=>false);
    return result;
  };
  const retire = async (generation, ids, post) => {
    const ledger = generations.get(generation);
    const ownedElsewhere = id => [...generations].some(([other, value])=>other!==generation && (value.sources.has(id)||value.claimed.has(id)));
    const pending = new Set(ids.filter(id=>id&&!ledger.claimed.has(id)&&!ledger.attempted.has(id)&&!ownedElsewhere(id)));
    while (pending.size) {
      // Children must be positively retired before a parent request. A previous
      // uncertain child attempt also prevents the parent from being replayed.
      for (const id of pending) if (ledger.claimed.has(id)||ownedElsewhere(id)) pending.delete(id);
      const ready = [...pending].filter(id=>![...ledger.sources.values()].some(source=>source.parent===id));
      if (!pending.size) return true;
      if (!ready.length) return false;
      const batch = ready.slice(0,100);
      for (const id of batch) { ledger.attempted.add(id); pending.delete(id); }
      let data;
      try { ({data} = await post(cleanupEndpoint,{sessionIds:batch})); }
      catch { return false; } // Unknown outcome: never replay this transaction.
      const confirmed = new Set([...(data?.discardedSessionIds || []),...(data?.missingSessionIds || [])]);
      if (batch.some(id=>!confirmed.has(id))) return false;
      // Keep attempted as a no-retry tombstone, but release confirmed family edges.
      for (const id of batch) ledger.sources.delete(id);
    }
    return true;
  };
  const store = {
    get:()=>state,set,remember,
    subscribe:listener=>{listeners.add(listener);return()=>listeners.delete(listener);},clear,
    trackSources:sources=>track(state.generation,sources),
    beginSource:(key,reading,token)=>({generation:state.generation,key,reading,token}),
    async resolveSource(owner, source, apply, post) {
      const id = sourceId(source), ledger = generations.get(owner.generation);
      if (!ledger || !id) return false;
      const row = state.draft.bills.find(bill=>bill.key===owner.key);
      if (state.generation===owner.generation && state.status.phase==='edit' && row?.[owner.reading]===owner.token) {
        track(owner.generation,[source]);
        set(current=>({...current,draft:{...current.draft,bills:current.draft.bills.map(bill=>bill.key===owner.key ? {...apply(bill,current.draft),[owner.reading]:null} : bill)}}));
        return true;
      }
      // A skipped/removed/old-generation result is unused only if it was never
      // owned or sent by this generation. Never clean a duplicate claimed ID.
      if (ledger.sources.has(id) || ledger.claimed.has(id)) return false;
      track(owner.generation,[source]);
      return cleanup(owner.generation,[id],post);
    },
    async discardSources(post) {
      if (state.status.phase!=='edit' || state.command) return false;
      record(state);
      const generation = state.generation, ids = [...generations.get(generation).sources.keys()];
      clear();
      return cleanup(generation,ids,post);
    },
  };
  record(state);
  return store;
}

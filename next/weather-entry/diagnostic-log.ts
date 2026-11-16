import { Worker } from 'node:worker_threads'
import { createRequire } from 'node:module'
import path from 'node:path'

// All file/SQLite I/O runs outside the trading thread. At most 1,000 messages
// may be outstanding; failure drops diagnostics, never trading reservations.
export class DiagnosticLog {
  private worker?: Worker
  private pending = 0
  dropped = 0
  failed = 0
  constructor(databasePath: string, directory = path.join(path.dirname(databasePath), 'weather-entry-logs')) {
    try {
      this.worker = new Worker(`
        const {parentPort,workerData}=require('node:worker_threads');
        const fs=require('node:fs'),path=require('node:path');
        let db; let lastCleanup=0;
        parentPort.on('message', row=>{
          let failed=false;
          try { console.log(JSON.stringify({at:row.at,service:'weather-entry',runId:row.runId,event:row.event,...row.fields})); } catch { failed=true; }
          try {
            fs.mkdirSync(workerData.directory,{recursive:true});
            fs.appendFileSync(path.join(workerData.directory,row.at.slice(0,10)+'.jsonl'),JSON.stringify(row)+'\\n');
            if(Date.now()-lastCleanup>3600000){
              lastCleanup=Date.now();
              const cutoff=new Date(Date.now()-30*86400000).toISOString().slice(0,10);
              for(const file of fs.readdirSync(workerData.directory))
                if(/^\\d{4}-\\d{2}-\\d{2}\\.jsonl$/.test(file)&&file.slice(0,10)<cutoff)
                  fs.unlinkSync(path.join(workerData.directory,file));
            }
          }catch{failed=true;}
          try {
            if(!db){const Database=require(workerData.sqlite);db=new Database(workerData.databasePath,{fileMustExist:true,timeout:0});}
            const f=row.fields;
            const key=typeof f.cityDay==='string'?f.cityDay:typeof f.cityId==='number'&&typeof f.day==='string'?f.cityId+':'+f.day:null;
            db.prepare('INSERT INTO weather_entry_events (at,run_id,event,city_key,fields) VALUES (?,?,?,?,?)')
              .run(row.at,row.runId,row.event,key,JSON.stringify(f));
            // Bounded cleanup; the 30-day archive is authoritative if SQLite is busy.
            if(row.event==='heartbeat')db.prepare('DELETE FROM weather_entry_events WHERE id IN (SELECT id FROM weather_entry_events WHERE id < (SELECT max(id)-20000 FROM weather_entry_events) LIMIT 200)').run();
          }catch{failed=true;}
          if(failed && row.event==='heartbeat') {try{console.error(JSON.stringify({service:'weather-entry',event:'diagnostic_storage_failed',at:row.at}));}catch{}}
          parentPort.postMessage({failed});
        });
      `, { eval: true, workerData: { databasePath, directory, sqlite: createRequire(import.meta.url).resolve('better-sqlite3') } })
      this.worker.on('message', ({ failed }) => { this.pending = Math.max(0, this.pending - 1); if (failed) this.failed++ })
      this.worker.on('error', () => { this.failed++; this.dropped += this.pending; this.pending = 0; this.worker = undefined })
      this.worker.on('exit', () => { this.worker = undefined })
      this.worker.unref()
    } catch { this.failed++ }
  }
  write(runId: string, event: string, fields: Record<string, unknown> = {}) {
    if (!this.worker || this.pending >= 1000) { this.dropped++; return }
    try {
      this.worker.postMessage({at:new Date().toISOString(),runId,event,fields})
      this.pending++
    } catch { this.dropped++ }
  }
  stats() { return { pending: this.pending, dropped: this.dropped, failed: this.failed, available: !!this.worker } }
  async close() { await this.worker?.terminate(); this.worker = undefined }
}

export class DiagnosticChanges {
  private states = new Map<string, { signature: string; at: number; repeats: number }>()
  observe(key: string, signature: string, now: number) {
    const previous = this.states.get(key)
    if (previous?.signature === signature && now - previous.at < 60_000) { previous.repeats++; return undefined }
    this.states.set(key, { signature, at: now, repeats: 0 })
    // Only a small number of active city days should be retained.
    if (this.states.size > 100) this.states.delete(this.states.keys().next().value!)
    return { previousReason: previous?.signature, suppressedRepeats: previous?.repeats ?? 0 }
  }
}

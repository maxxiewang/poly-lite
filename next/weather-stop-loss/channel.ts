import { shouldTrigger, sellShares, type Book } from './logic'
import type { StopStore, StopPosition } from './store'
import { assess, weatherEvidence } from './review'

export class StopChannel {
  private firstAsk = new Map<string,number>()
  constructor(private store:StopStore, private percent:number, private deps:{
    book:(token:string)=>Promise<Book>; balance:(token:string)=>Promise<number>; blocked:(token:string)=>boolean
    weather:typeof weatherEvidence; decide:typeof assess
  }) {}
  async step(p:StopPosition) {
    const {wallet,token} = p
    if (this.deps.blocked(token)) return
    if (p.state === 'sizing') { await this.sizeExit(p); return }
    let plan = this.store.review(wallet,token)
    if (p.state === 'watching') {
      const book = await this.deps.book(token)
      if (!shouldTrigger(book)) { this.firstAsk.delete(token); return }
      const first = this.firstAsk.get(token)
      const now = Date.now()
      if (first === undefined || now-first > 20000) { this.firstAsk.set(token,now); return }
      if (now-first < 5000) return
      this.firstAsk.delete(token)
      this.store.db.transaction(() => {
        this.store.save({...p,state:'reviewing',note:'dsh_review_due'})
        this.store.db.prepare('INSERT OR REPLACE INTO weather_stop_reviews(wallet,token) VALUES (?,?)').run(wallet,token)
        this.store.event(wallet,token,'dsh_channel_open',{ask:book.ask})
      }).immediate()
      plan = this.store.review(wallet,token)
    }
    if (!plan || (plan.due>Date.now() && plan.metar===null)) return
    const weather = await this.deps.weather(token)
    if (plan.due>Date.now() && (!weather.latestMetar || weather.latestMetar <= (plan.metar ?? ''))) return
    const book = await this.deps.book(token)
    const result = await this.deps.decide(p,book,weather,{reason:plan.reason,due:plan.due,metar:plan.metar})
    const fresh = this.store.get(wallet,token)
    if (fresh?.state !== 'reviewing' || this.deps.blocked(token)) return
    if (result.action==='HOLD') {
      const due = Date.now()+60000*result.minutes
      this.store.db.transaction(() => {
        this.store.db.prepare('UPDATE weather_stop_reviews SET due=?,metar=?,reason=? WHERE wallet=? AND token=?')
          .run(due,result.wakeOnMetar ? weather.latestMetar : null,result.reason,wallet,token)
        this.store.event(wallet,token,'dsh_hold',{...result,due,book})
      }).immediate()
      return
    }
    this.store.db.transaction(() => {
      this.store.db.prepare('UPDATE weather_stop_reviews SET due=0,metar=NULL,reason=?,percent=? WHERE wallet=? AND token=?')
        .run(result.reason,this.percent,wallet,token)
      this.store.save({...fresh,state:'sizing',note:'dsh_exit'})
      this.store.event(wallet,token,'dsh_exit',{reason:result.reason,percent:this.percent,book})
    }).immediate()
    await this.sizeExit(fresh)
  }

  private async sizeExit(p:StopPosition) {
    const {wallet,token} = p
    const available = await this.deps.balance(token)
    if (!Number.isFinite(available) || available<0) throw new Error('invalid_balance')
    this.store.db.transaction(() => {
      const current = this.store.get(wallet,token)
      const percent = this.store.review(wallet,token)?.percent
      if (current?.state !== 'sizing' || !percent || this.deps.blocked(token)) return
      const target = sellShares(available*percent/100,available)
      this.store.db.prepare('UPDATE weather_stop_reviews SET target=? WHERE wallet=? AND token=?').run(target,wallet,token)
      this.store.save({...current,remaining:target,state:target>0?'exiting':'done',note:'dsh_exit_sized'})
      this.store.event(wallet,token,'exit_target_locked',{available,percent,target})
    }).immediate()
  }
}

import { STOP_PRICE, shouldTrigger, sellShares, type Book } from './logic'
import type { StopStore, StopPosition } from './store'
import { centsDiff } from './market'
import { StopTape } from './history'
import { type assess, invalidExit, marketWake, reviewInput, type Appointment } from './review'

function noBuyer(askCents: number | null | undefined, bid: number | null) {
  return bid === null && askCents != null && askCents > 0 && askCents <= 0.1
}

export class StopChannel {
  private firstAsk = new Map<string,number>()
  constructor(private store:StopStore, private percent:number, private deps:{
    book:(token:string)=>Promise<Book>; balance:(token:string)=>Promise<number>; blocked:(token:string)=>boolean
    decide:typeof assess; tape?:(token:string)=>StopTape
  }) {}
  private tapes = new Map<string,StopTape>()

  private tape(token: string) {
    let tape = this.tapes.get(token)
    if (!tape) {
      tape = this.deps.tape?.(token) ?? new StopTape(token)
      this.tapes.set(token, tape)
    }
    return tape
  }

  sync(positions: StopPosition[]) {
    const active = new Set(positions.filter(p => ['watching','reviewing'].includes(p.state)).map(p => p.token))
    for (const token of Array.from(this.tapes.keys())) if (!active.has(token)) {
      this.tapes.delete(token)
      this.firstAsk.delete(token)
    }
    for (const token of Array.from(active)) this.tape(token)
  }

  sample(onError: (token:string, error:unknown) => void) {
    for (const [token, tape] of Array.from(this.tapes)) {
      try {
        if (!this.deps.blocked(token)) void tape.sample().catch(error => onError(token,error))
      } catch (error) { onError(token,error) }
    }
  }

  private pause(wallet:string, token:string, askCents:number) {
    this.store.db.transaction(() => {
      const current = this.store.get(wallet,token)
      if (!current || !['watching','reviewing'].includes(current.state) || this.deps.blocked(token)) return
      this.store.save({...current,state:'paused',note:'no_buyer_at_floor'})
      this.store.db.prepare('UPDATE weather_stop_reviews SET due=0,metar=NULL,appointment=NULL,reason=NULL WHERE wallet=? AND token=?')
        .run(wallet,token)
      this.store.event(wallet,token,'dsh_paused',{askCents,marketTitle:current.title})
    }).immediate()
    this.tapes.delete(token)
    this.firstAsk.delete(token)
  }

  async step(p:StopPosition) {
    const {wallet,token} = p
    if (this.deps.blocked(token)) return
    if (p.state === 'sizing') { await this.sizeExit(p); return }
    let plan = this.store.review(wallet,token)
    if (p.state === 'paused') {
      const book = await this.deps.book(token)
      if (book.bid == null && !(book.ask != null && book.ask > 0.001)) return
      this.store.db.transaction(() => {
        const current = this.store.get(wallet,token)
        if (current?.state !== 'paused' || this.deps.blocked(token)) return
        this.store.save({...current,state:plan?'reviewing':'watching',note:plan?'dsh_review_due':''})
        this.store.event(wallet,token,'dsh_resumed',{marketTitle:current.title})
      }).immediate()
      return
    }
    if (p.state!=='watching' && p.state!=='reviewing') return
    const watching = p.state==='watching'
    const book = watching ? await this.deps.book(token) : null
    if (this.store.get(wallet,token)?.state!==p.state || this.deps.blocked(token)) return
    if (book?.ask!=null && noBuyer(book.ask*100,book.bid)) return this.pause(wallet,token,book.ask*100)
    const tape = this.tape(token)
    const current = await tape.latest()
    if (this.tapes.get(token)!==tape || !current.holder || this.deps.blocked(token)) return
    const pair = tape.pair!
    const higher = pair.higher?.yesTokenId ?? null
    const {ask,bid} = current.holder
    if (noBuyer(ask,bid)) return this.pause(wallet,token,ask!)
    const previous = watching ? null : plan?.appointment
    const madisAt = pair.weather.crossRisk ? pair.weather.madis?.observedAt : undefined
    const since = Math.max(current.holder.at-300000,previous?.dropResetAt ?? 0)
    const peak = tape.frames.reduce((high,f)=>f.holder?.ask!=null && f.holder.at>=since && f.holder.at<=current.holder!.at
      ? Math.max(high,f.holder.ask) : high,0)
    const drop = ask==null ? 0 : centsDiff(peak,ask)
    let signal = drop>=10 ? 'RAPID_DROP'
      : madisAt && madisAt>(previous?.madisAt ?? 0) ? 'MADIS_RISK' : null

    // Only the fixed price threshold requires a second REST observation.
    const low = book ? shouldTrigger(book) : ask!=null && ask<=STOP_PRICE*100
    const armed = watching || (previous && tape.frames.some(f=>f.at>=previous.baseline.at &&
      f.holder?.ask!=null && f.holder.ask>STOP_PRICE*100))
    if (!low || !armed || signal) this.firstAsk.delete(token)
    else {
      const first = this.firstAsk.get(token)
      const now = Date.now()
      if (first===undefined || now-first>20000) this.firstAsk.set(token,now)
      else if (now-first>=5000) {
        this.firstAsk.delete(token)
        signal='LOW_ASK'
      }
    }
    if (watching) {
      if (!signal) return
      this.store.db.transaction(() => {
        this.store.save({...p,state:'reviewing',note:'dsh_review_due'})
        this.store.db.prepare('INSERT OR REPLACE INTO weather_stop_reviews(wallet,token) VALUES (?,?)').run(wallet,token)
        this.store.event(wallet,token,'dsh_channel_open',{ask:book?.ask,wake:signal,drop,weather:pair.weather})
      }).immediate()
      plan = this.store.review(wallet,token)
    }
    if (!plan) return
    const wake = watching ? signal : plan.due <= Date.now() ? (plan.due ? 'timer' : 'review_due')
      : plan.metar !== null && pair.latestMetar && pair.latestMetar > plan.metar ? 'METAR'
      : (plan.appointment && marketWake(plan.appointment, tape.frames, higher)) || signal
    if (!wake || this.tapes.get(token) !== tape || this.deps.blocked(token)) return
    const input = reviewInput(pair,current,tape.frames,wake,plan,tape.madisHistory())
    const result = await this.deps.decide(token,input)
    if (this.tapes.get(token) !== tape || this.deps.blocked(token)) return
    const after = await tape.latest(result.action === 'EXIT')
    const fresh = this.store.get(wallet,token)
    if (this.tapes.get(token) !== tape || fresh?.state !== 'reviewing' || this.deps.blocked(token)) return
    if (after.holder && noBuyer(after.holder.ask,after.holder.bid)) return this.pause(wallet,token,after.holder.ask!)
    const seen = { madisAt:madisAt ?? previous?.madisAt,
      dropResetAt:drop>=10 ? current.holder.at : previous?.dropResetAt }
    const evidence = { wake, drop, weather:input.weather, current, after, holding:input.holding, challenger:input.challenger, gap:input.gap }
    if (result.action === 'HOLD') {
      const at = Date.now()
      const appointment: Appointment = { at, baseline:current, higherToken:higher, ...seen,
        nextCheck:result.nextCheck, marketWatches:result.marketWatches ?? [] }
      // A crossing after the input snapshot may already have come and gone while DSH was running.
      const crossed = marketWake({...appointment, at:current.at},tape.frames,tape.pair?.higher?.yesTokenId ?? null)
      const lostLead = current.askGap != null && current.askGap >= 0 && after.askGap != null && after.askGap < 0
      const due = at + (crossed || lostLead ? 0 : 1000 * result.reviewAfterSeconds)
      this.store.db.transaction(() => {
        this.store.db.prepare('UPDATE weather_stop_reviews SET due=?,metar=?,reason=?,appointment=? WHERE wallet=? AND token=?')
          .run(due,result.wakeOnMetar ? pair.latestMetar : null,result.reason,JSON.stringify(appointment),wallet,token)
        this.store.event(wallet,token,'dsh_hold',{...result,due,crossed,lostLead,...evidence})
      }).immediate()
      return
    }
    const invalid = invalidExit(current,after,higher === tape.pair?.higher?.yesTokenId)
    if (invalid) {
      // Keep the original review open. No exit intent or percentage has been committed.
      const at = Date.now()
      const retry: Appointment = { at, baseline:current, higherToken:higher, ...seen, marketWatches:[],
        nextCheck:'上次退出决定已失效，请用最新双档盘口重新判断。' }
      this.store.db.transaction(() => {
        this.store.db.prepare('UPDATE weather_stop_reviews SET due=?,metar=NULL,appointment=?,reason=? WHERE wallet=? AND token=?')
          .run(at + (invalid === 'incomplete_pair' ? 30000 : 2000),JSON.stringify(retry),
            '退出决定已失效。此前判断为' + result.reason,wallet,token)
        this.store.event(wallet,token,'dsh_exit_invalidated',{...evidence,invalid,reason:result.reason})
      }).immediate()
      return
    }
    this.store.db.transaction(() => {
      this.store.db.prepare('UPDATE weather_stop_reviews SET due=0,metar=NULL,appointment=NULL,reason=?,percent=? WHERE wallet=? AND token=?')
        .run(result.reason,this.percent,wallet,token)
      this.store.save({...fresh,state:'sizing',note:'dsh_exit'})
      this.store.event(wallet,token,'dsh_exit',{reason:result.reason,percent:this.percent,...evidence})
    }).immediate()
    this.tapes.delete(token)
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

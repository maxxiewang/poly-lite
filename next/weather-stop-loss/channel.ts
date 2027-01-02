import { leadTrend, sustainedLead } from './trend'
import { ALERT_RULES, EXIT_PERCENT, EXIT_RULES, type Alert, sellShares, type Book } from './logic'
import type { StopStore, StopPosition } from './store'
import { centsDiff } from './market'
import { StopTape } from './history'
import { type assess, exitGate, marketWake, reviewInput, type Appointment } from './review'

function pauseReason(ask: number | null, bid: number | null) {
  if (bid === null && ask !== null && ask > 0 && ask <= 0.1) return 'no_buyer_at_floor'
  if (ask === null && bid !== null && bid >= 99.9) return 'no_seller_at_ceiling'
  return null
}

function bookCents(book: Book) {
  return { ask: book.ask == null ? null : book.ask*100, bid: book.bid == null ? null : book.bid*100 }
}

export class StopChannel {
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

  private pauseIfNeeded(wallet:string, token:string, {ask,bid}:{ask:number|null;bid:number|null}) {
    const note = pauseReason(ask,bid)
    if (!note) return false
    this.store.db.transaction(() => {
      const current = this.store.get(wallet,token)
      if (!current || !['watching','reviewing'].includes(current.state) || this.deps.blocked(token)) return
      this.store.save({...current,state:'paused',note})
      this.store.db.prepare('UPDATE weather_stop_reviews SET due=0,metar=NULL,appointment=NULL,reason=NULL WHERE wallet=? AND token=?')
        .run(wallet,token)
      this.store.event(wallet,token,'dsh_paused',{note,askCents:ask,bidCents:bid,marketTitle:current.title})
    }).immediate()
    this.tapes.delete(token)
    return true
  }

  async step(p:StopPosition) {
    const {wallet,token} = p
    if (this.deps.blocked(token)) return
    if (p.state === 'sizing') { await this.sizeExit(p); return }
    let plan = this.store.review(wallet,token)
    if (p.state === 'paused') {
      const book = await this.deps.book(token)
      const {ask,bid} = bookCents(book)
      if ((ask === null && bid === null) || pauseReason(ask,bid)) return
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
    const tape = this.tape(token)
    const current = await tape.latest()
    if (this.tapes.get(token)!==tape || !current.holder || this.deps.blocked(token)) return
    const pair = tape.pair!
    const higher = pair.higher?.yesTokenId ?? null
    if (this.pauseIfNeeded(wallet,token,current.holder)) return
    const {ask} = current.holder
    const previous = watching ? null : plan?.appointment
    const since = Math.max(current.holder.at-ALERT_RULES.dropMinutes*60000,previous?.dropResetAt ?? 0)
    const peak = tape.frames.reduce((high,f)=>f.holder?.ask!=null && f.holder.at>=since && f.holder.at<=current.holder!.at
      ? Math.max(high,f.holder.ask) : high,0)
    const drop = ask==null ? 0 : centsDiff(peak,ask)
    const sustained = sustainedLead(tape.frames)
    const trend = leadTrend(tape.frames)
    const newLeadAlert = sustained?.qualified && (previous?.sustainedAt ?? -1) < sustained.since
    const signal: Alert | null = drop >= ALERT_RULES.dropCents ? 'RAPID_DROP'
      : newLeadAlert ? 'SUSTAINED_LEAD'
      : !plan?.alert && trend.route === 'LARGE_LEAD' ? 'LARGE_LEAD' : null

    // Persist the alert separately from DSH's schedule. A legacy appointment
    // may still wake DSH, but cannot authorize an exit on its own.
    if (watching && !signal) return
    if (signal && (watching || !plan?.alert)) {
      this.store.db.transaction(() => {
        const fresh = this.store.get(wallet,token)
        if (fresh?.state !== p.state || this.deps.blocked(token)) return
        if (watching) {
          this.store.save({...fresh,state:'reviewing',note:'dsh_review_due'})
          this.store.db.prepare('INSERT OR REPLACE INTO weather_stop_reviews(wallet,token,alert) VALUES (?,?,?)')
            .run(wallet,token,signal)
        } else {
          this.store.db.prepare('UPDATE weather_stop_reviews SET alert=? WHERE wallet=? AND token=?').run(signal,wallet,token)
        }
        this.store.event(wallet,token,'dsh_channel_open',{marketTitle:p.title,current,wake:signal,drop,sustained,trend,weather:pair.weather})
      }).immediate()
      plan = this.store.review(wallet,token)
    }
    if (!plan) return
    // Re-evaluate risk on every tick, even during a long model appointment.
    const newlyEligible = exitGate(pair,plan.alert,trend) === 'allowed' &&
      trend.route !== previous?.baselineTrend?.route
    const wake = watching ? signal : plan.due <= Date.now() ? (plan.due ? 'timer' : 'review_due')
      : plan.metar !== null && pair.latestMetar && pair.latestMetar > plan.metar ? 'METAR'
      : (plan.appointment && marketWake(plan.appointment, tape.frames, higher)) || signal || (newlyEligible ? 'EXIT_READY' : null)
    if (!wake || this.tapes.get(token) !== tape || this.deps.blocked(token)) return
    const input = reviewInput(pair,current,tape.frames,wake,plan,tape.madisHistory(),trend)
    if (this.store.get(wallet,token)?.state !== 'reviewing') return
    const result = await this.deps.decide(token,input)
    if (this.tapes.get(token) !== tape || this.deps.blocked(token)) return
    const after = await tape.latest()
    if (this.tapes.get(token)!==tape || this.store.get(wallet,token)?.state!=='reviewing' || this.deps.blocked(token)) return
    if (after.holder && this.pauseIfNeeded(wallet,token,after.holder)) return
    const afterRival = tape.pair?.higher
    const {samples,incompleteOrDiscontinuous,firstAt} = input.history60m
    const evidence = { marketTitle:p.title, wake, alert:plan.alert, gate:input.gate, exitAllowed:input.exitAllowed,
      sampling60m:{samples,incompleteOrDiscontinuous,firstAt},
      drop, weather:input.weather, current, holding:input.holding,
      challenger:input.challenger, gap:input.gap, trend:input.trend, sustainedLead:input.sustainedLead }
    // Require the same evidence both at model input and when its answer arrives.
    const afterTrend = leadTrend(tape.frames)
    const invalid = result.action === 'HOLD' ? null : !input.exitAllowed ? 'trend_not_eligible'
      : higher !== afterRival?.yesTokenId || after.askGap == null || tape.pair?.gap ? 'incomplete_pair'
      : after.askGap >= 0 ? 'lead_recovered'
      : !input.trend.route || !afterTrend.routes.includes(input.trend.route) ? 'trend_changed' : null
    if (result.action === 'HOLD' || invalid) {
      // A rejected EXIT has no DSH appointment. Recheck shortly and consume
      // this alert just like a HOLD so the same drop does not trigger a loop.
      const hold = result.action === 'HOLD' ? result : {
        reason:'程序拦截退出，需重新确认退出条件', nextCheck:'重新核对竞争档、盘口覆盖与退出依据',
        marketWatches:[], wakeOnMetar:false, reviewAfterSeconds:30,
      }
      const seen = { sustainedAt:sustained?.qualified ? current.at : undefined,
        dropResetAt:drop >= ALERT_RULES.dropCents ? current.holder.at : previous?.dropResetAt }
      const at = Date.now()
      const appointment: Appointment = { at, baseline:current, baselineTrend:input.trend, higherToken:higher, challenger:input.challenger, ...seen,
        nextCheck:hold.nextCheck, marketWatches:hold.marketWatches ?? [] }
      // A crossing after the input snapshot may already have come and gone while DSH was running.
      const crossed = marketWake({...appointment, at:current.at},tape.frames,afterRival?.yesTokenId ?? null)
      const lostLead = higher === afterRival?.yesTokenId && current.askGap != null && current.askGap >= 0 &&
        after.askGap != null && after.askGap < 0
      const seconds = invalid || !plan.alert ? hold.reviewAfterSeconds
        : input.exitAllowed ? Math.min(hold.reviewAfterSeconds, EXIT_RULES.eligibleReviewSeconds)
        : Math.max(hold.reviewAfterSeconds, EXIT_RULES.inactiveReviewSeconds)
      const due = at + (crossed || lostLead ? 0 : 1000 * seconds)
      this.store.db.transaction(() => {
        if (this.store.get(wallet,token)?.state !== 'reviewing') return
        this.store.db.prepare('UPDATE weather_stop_reviews SET due=?,metar=?,reason=?,appointment=? WHERE wallet=? AND token=?')
          .run(due,hold.wakeOnMetar ? pair.latestMetar : null,hold.reason,JSON.stringify(appointment),wallet,token)
        this.store.event(wallet,token,invalid ? 'dsh_exit_invalidated' : 'dsh_hold',{
          ...result,due,crossed,lostLead,after,afterChallenger:afterRival?.label ?? null,...evidence,
          ...(invalid ? { invalid,afterTrend } : {}),
        })
      }).immediate()
      return
    }
    const committed = this.store.db.transaction(() => {
      const fresh = this.store.get(wallet,token)
      if (fresh?.state !== 'reviewing') return false
      this.store.db.prepare('UPDATE weather_stop_reviews SET due=0,metar=NULL,appointment=NULL,reason=?,percent=? WHERE wallet=? AND token=?')
        .run(result.reason,this.percent,wallet,token)
      this.store.save({...fresh,state:'sizing',note:'dsh_exit'})
      this.store.event(wallet,token,'dsh_exit',{reason:result.reason,percent:this.percent,after,afterTrend,...evidence})
      return true
    }).immediate()
    if (!committed) return
    this.tapes.delete(token)
    await this.sizeExit(p)
  }

  private async sizeExit(p:StopPosition) {
    const {wallet,token} = p
    const available = await this.deps.balance(token)
    if (!Number.isFinite(available) || available<0) throw new Error('invalid_balance')
    const percent = this.store.review(wallet,token)?.percent
    if (!percent) return
    // Only apply the fallback once, before locking the target. Preserve legacy decisions.
    const minSize = percent === EXIT_PERCENT ? (await this.deps.book(token)).minSize : null
    const planned = sellShares(available*percent/100,available)
    const fullExit = minSize !== null && planned < minSize
    const target = fullExit ? sellShares(available,available) : planned
    const effectivePercent = fullExit ? 100 : percent
    this.store.db.transaction(() => {
      const current = this.store.get(wallet,token)
      if (current?.state !== 'sizing' || this.store.review(wallet,token)?.percent !== percent || this.deps.blocked(token)) return
      this.store.db.prepare('UPDATE weather_stop_reviews SET target=?,percent=? WHERE wallet=? AND token=?').run(target,effectivePercent,wallet,token)
      this.store.save({...current,remaining:target,state:target>0?'exiting':'done',note:'dsh_exit_sized'})
      this.store.event(wallet,token,'exit_target_locked',{available,percent:effectivePercent,target,planned,minSize,fullExit})
    }).immediate()
  }
}

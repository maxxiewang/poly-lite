export type TerminalBook = { token: string; bid: number | null; ask: number | null }
export type TerminalEvidence = { reason: 'near_terminal'; token: string; label: string; bid: number | null; ask: number | null; confirmedAt: number; otherBuckets: number }

export function terminalLeader(tokens: readonly string[], panel: readonly TerminalBook[]): TerminalBook | undefined {
  if (tokens.length < 2 || new Set(tokens).size !== tokens.length || panel.length !== tokens.length ||
      new Set(panel.map(b=>b.token)).size !== tokens.length || panel.some(b=>!tokens.includes(b.token))) return
  const valid = (p:number|null) => p===null || Number.isFinite(p)&&p>0&&p<=1
  if (panel.some(b=>!valid(b.ask)||!valid(b.bid)||(b.ask!==null&&b.bid!==null&&b.bid>b.ask))) return
  const leaders=panel.filter(b=>b.ask!==null?b.ask>=.999:b.bid!==null&&b.bid>=.999)
  if (leaders.length!==1) return
  const leader=leaders[0]
  if (!panel.every(b=>b.token===leader.token || b.ask!==null&&b.ask<=.001)) return
  return leader
}

export class TerminalConfirmation {
  private previous = new Map<string,{token:string;at:number;identity:string}>()
  reset(key?:string) { if(key===undefined)this.previous.clear();else this.previous.delete(key) }
  observe(key:string,tokens:readonly string[],panel:readonly TerminalBook[],at:number) {
    const leader=terminalLeader(tokens,panel)
    if(!leader){this.reset(key);return}
    const identity=[...tokens].sort().join(',')
    const previous=this.previous.get(key)
    this.previous.set(key,{token:leader.token,at,identity})
    // Separate HTTP rounds, not two reads of the same panel. Long gaps restart confirmation.
    if(previous?.token===leader.token&&previous.identity===identity&&at-previous.at>=15_000&&at-previous.at<=180_000) return leader
  }
}

export async function readTerminalBook(token:string):Promise<TerminalBook> {
  const response=await fetch('https://clob.polymarket.com/book?token_id='+token,
    {cache:'no-store',signal:AbortSignal.timeout(2_000)})
  if(!response.ok)throw new Error('terminal_book_http_error')
  const b=await response.json()
  const at=Number(b.timestamp)
  if(b.asset_id!==token||!Array.isArray(b.asks)||!Array.isArray(b.bids)||!Number.isSafeInteger(at)||at<=0||at>Date.now()+1000)throw new Error('invalid_terminal_book')
  const levels=(rows:unknown[])=>rows.map(row=>{
    const p=Number((row as {price:unknown}).price),s=Number((row as {size:unknown}).size)
    if(!Number.isFinite(p)||p<=0||p>1||!Number.isFinite(s)||s<=0)throw new Error('invalid_terminal_level')
    return p
  })
  const asks=levels(b.asks),bids=levels(b.bids)
  return {token,ask:asks.length?Math.min(...asks):null,bid:bids.length?Math.max(...bids):null}
}

export async function readTerminalPanel(tokens:readonly string[],read=readTerminalBook) {
  const panel:TerminalBook[]=[]
  // Limit concurrent calls and require every bucket; a single failure invalidates the round.
  for(let i=0;i<tokens.length;i+=4)panel.push(...await Promise.all(tokens.slice(i,i+4).map(read)))
  return panel
}

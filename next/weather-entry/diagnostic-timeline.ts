import type {EntryEvent} from './status-types'
export function diagnosticTimeline(events: EntryEvent[]) {
  const guards=new Map<string,EntryEvent>()
  const failures=new Set(events.filter(e=>e.event==='order_not_sent'&&typeof e.fields.attemptId==='string').map(e=>e.fields.attemptId as string))
  for(const e of events)if(e.event==='submission_guard_rejected'&&typeof e.fields.attemptId==='string')guards.set(e.fields.attemptId,e)
  const groups:{row:EntryEvent;count:number;earliest:string}[]=[]
  for(const original of events){
    if(['first_touch','order_claim','order_queued'].includes(original.event)||original.event==='pre_submit'&&original.fields.reason==='ready')continue
    if(original.event==='submission_guard_rejected'&&typeof original.fields.attemptId==='string'&&failures.has(original.fields.attemptId))continue
    const guard=typeof original.fields.attemptId==='string'?guards.get(original.fields.attemptId):undefined
    const row=original.event==='order_not_sent'&&guard?{...original,fields:{...original.fields,reason:guard.fields.reason}}:original
    const previous=groups.at(-1)
    const signature=(e:EntryEvent)=>JSON.stringify([e.runId,e.event,e.fields.reason,e.fields.errorCategory,e.fields.bucket])
    if(previous&&signature(previous.row)===signature(row)){previous.count++;previous.earliest=row.at}
    else groups.push({row,count:1,earliest:row.at})
  }
  return groups
}

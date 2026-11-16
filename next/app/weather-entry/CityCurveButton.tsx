'use client'
import {useState} from 'react'
import {LineChart} from 'lucide-react'
import {WeatherNwpDialog} from '../weather/WeatherNwpDialog'
import type {WeatherCity} from '../weather/cities'
export function CityCurveButton({city,day}:{city:WeatherCity;day:string}) {
 const [card,setCard]=useState<{city:WeatherCity;date:string;metarRows:{observedAtLocal:string;tempC:number|null}[]}|null>(null)
 const [loading,setLoading]=useState(false),[error,setError]=useState(false)
 async function open(){
  setLoading(true);setError(false)
  try {
   const response=await fetch('/api/weather-dashboard',{cache:'no-store',signal:AbortSignal.timeout(10000)})
   if(!response.ok)throw new Error('unavailable')
   const data=await response.json()
   if(!data.success)throw new Error('unavailable')
   const match=data.cards?.find((c:{city:WeatherCity;date:string})=>c.city.id===city.id&&c.date===day)
   setCard({city,date:day,metarRows:match?.metarRows??[]})
  }catch{setError(true)}finally{setLoading(false)}
 }
 return <><button type="button" disabled={loading} onClick={()=>void open()} aria-label={city.nameCn+' '+day+' 曲线'} className="ml-2 inline-flex min-h-11 items-center gap-1 text-xs text-sky-700 hover:underline focus-visible:outline focus-visible:outline-2 dark:text-sky-400 sm:min-h-7"><LineChart size={12}/>{loading?'加载中':error?'重试曲线':'曲线'}</button>
 {error&&<span role="status" className="sr-only">曲线数据加载失败，请重试</span>}
 {card&&<WeatherNwpDialog card={card} onClose={()=>setCard(null)}/>}</>
}

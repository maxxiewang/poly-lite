'use client'

import React, { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

const usePanelLayout = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** Portal keeps details outside table flow and overflow containers. */
export function HoverDetails({label,children,className=''}:{label:string;children:ReactNode;className?:string}) {
  const [open,setOpen]=useState(false)
  const [position,setPosition]=useState<{left:number;top:number;maxHeight:number}|null>(null)
  const trigger=useRef<HTMLButtonElement>(null), panel=useRef<HTMLDivElement>(null)
  const timer=useRef<ReturnType<typeof setTimeout>>()
  const id=useId()
  const cancel=()=>clearTimeout(timer.current)
  const show=()=>{cancel();setOpen(true)}
  const leave=()=>{cancel();timer.current=setTimeout(()=>setOpen(false),180)}
  useEffect(()=>()=>clearTimeout(timer.current),[])
  usePanelLayout(()=>{
    if(!open){setPosition(null);return}
    const place=()=>{
      if(!trigger.current||!panel.current)return
      const r=trigger.current.getBoundingClientRect(),height=panel.current.scrollHeight
      const below=window.innerHeight-r.bottom-16, above=r.top-16
      const useAbove=below<Math.min(height,280)&&above>below
      const maxHeight=Math.max(80,Math.min(480,useAbove?above:below))
      const width=panel.current.getBoundingClientRect().width
      setPosition({left:Math.max(8,Math.min(r.left,window.innerWidth-width-8)),
        top:useAbove?Math.max(8,r.top-Math.min(height,maxHeight)-8):r.bottom+8,maxHeight})
    }
    place()
    window.addEventListener('resize',place)
    window.addEventListener('scroll',place,true)
    const observer=new ResizeObserver(place);if(panel.current)observer.observe(panel.current)
    return()=>{window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true);observer.disconnect()}
  },[open])
  useEffect(()=>{
    if(!open)return
    const outside=(e:PointerEvent)=>{if(!trigger.current?.contains(e.target as Node)&&!panel.current?.contains(e.target as Node))setOpen(false)}
    const key=(e:KeyboardEvent)=>{if(e.key==='Escape'){setOpen(false);if(panel.current?.contains(document.activeElement)){trigger.current?.focus();setOpen(false)}}}
    document.addEventListener('pointerdown',outside);document.addEventListener('keydown',key)
    return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',key)}
  },[open])
  const blur=(e:React.FocusEvent)=>{const next=e.relatedTarget as Node|null;if(!panel.current?.contains(next)&&!trigger.current?.contains(next))leave()}
  return <>
    <button ref={trigger} type="button" aria-expanded={open} aria-controls={open?id:undefined} aria-haspopup="dialog"
      className={'inline-flex items-center rounded-sm text-xs text-teal-700 underline decoration-teal-700/30 underline-offset-4 hover:decoration-current focus-visible:outline focus-visible:outline-2 dark:text-teal-400 '+className}
      onPointerEnter={e=>{if(e.pointerType==='mouse')show()}} onPointerLeave={e=>{if(e.pointerType==='mouse')leave()}}
      onFocus={()=>{if(window.matchMedia('(hover: hover)').matches)show()}} onBlur={blur}
      onClick={()=>{cancel();if(window.matchMedia('(hover: hover)').matches)show();else setOpen(v=>!v)}}>{label}</button>
    {open&&createPortal(<div ref={panel} id={id} role="dialog" aria-label={label}
      onPointerEnter={cancel} onPointerLeave={e=>{if(e.pointerType==='mouse')leave()}} onFocus={cancel} onBlur={blur}
      className="fixed z-[150] w-[440px] max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain border border-border bg-surface p-3 text-left text-xs leading-5 text-foreground shadow-lg whitespace-normal"
      style={{left:position?.left??8,top:position?.top??8,maxHeight:position?.maxHeight??480,visibility:position?'visible':'hidden'}}>
      <div className="mb-2 flex items-center justify-between gap-3 border-b border-border-muted pb-1">
        <span className="font-semibold">{label}</span>
        <button type="button" aria-label="关闭详情" className="min-h-11 min-w-11 text-muted-foreground hover:text-foreground focus-visible:outline focus-visible:outline-2 sm:min-h-8" onClick={()=>setOpen(false)}>关闭</button>
      </div>
      {children}
    </div>,document.body)}
  </>
}

// 浏览器标题里的部署地区标识。
//
// 同一份代码部署在两个互相隔离的机房：香港（hk.polylite.xyz）与瑞典
// （swe.polylite.xyz）。页面本身是预渲染的静态 HTML，标题不能依赖构建时的
// 环境变量（.env.production 是被 git 跟踪的共享文件，两台机器内容相同），
// 因此按访问域名在浏览器里补上地区后缀。
//
// 只取主机名最前面的一段标签做匹配，所以 hk.polylite.xyz、hk.polylite.xyz:3080
// 都会命中，而 polylite.xyz、localhost、IP 直连等未知主机名保持基础标题不变。

export const SITE_TITLE_BASE = 'Polylite'

export const SITE_REGION_BY_HOST_LABEL: Record<string, string> = {
  hk: '香港',
  swe: '瑞典',
}

export function siteRegionLabel(hostname: string | null | undefined): string | null {
  if (!hostname) return null
  const host = hostname.trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '')
  if (!host) return null
  return SITE_REGION_BY_HOST_LABEL[host.split('.')[0]] ?? null
}

export function siteDocumentTitle(hostname: string | null | undefined, base: string = SITE_TITLE_BASE): string {
  const region = siteRegionLabel(hostname)
  return region ? `${base} · ${region}` : base
}

// 直接内联在 <body> 开头的脚本：在首次绘制之前就把标题改好，
// 避免标签页先显示 "Polylite" 再跳成 "Polylite · 香港"。
export function siteTitleScript(base: string = SITE_TITLE_BASE): string {
  return (
    '(function(){try{var m=' + JSON.stringify(SITE_REGION_BY_HOST_LABEL) +
    ';var b=' + JSON.stringify(base) +
    ";var h=String((location.hostname||'')).toLowerCase().replace(/:\\d+$/,'').replace(/\\.$/,'');" +
    "var r=m[h.split('.')[0]];document.title=r?b+' \\u00b7 '+r:b}catch(e){}})();"
  )
}

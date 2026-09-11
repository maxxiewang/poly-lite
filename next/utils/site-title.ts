// 标签页标题里的部署地区。只有香港和瑞典两个机房，按访问域名写死即可。
export const TITLE_BY_HOST: Record<string, string> = {
  'hk.polylite.xyz': 'Polylite · 香港',
  'swe.polylite.xyz': 'Polylite · 瑞典',
}

/** 认不出的域名（localhost、IP 直连等）返回 null，调用方保持原标题不变。 */
export function titleForHostname(hostname: string): string | null {
  return TITLE_BY_HOST[hostname.toLowerCase()] ?? null
}

import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'

import {
  SITE_REGION_BY_HOST_LABEL,
  SITE_TITLE_BASE,
  siteDocumentTitle,
  siteRegionLabel,
  siteTitleScript,
} from '../utils/site-title'

// 在模拟的浏览器上下文里执行真正内联到页面里的那段脚本，验证转义后的字符串
// 仍然是可执行且结果正确的 JS，而不只是"看起来包含某个子串"。
function runSiteTitleScript(hostname: string): string {
  let title = SITE_TITLE_BASE
  const sandbox = {
    location: { hostname },
    document: {
      get title() {
        return title
      },
      set title(value: string) {
        title = value
      },
    },
  }
  vm.runInNewContext(siteTitleScript(), sandbox)
  return title
}

test('香港与瑞典域名解析出对应地区标签', () => {
  assert.equal(siteRegionLabel('hk.polylite.xyz'), '香港')
  assert.equal(siteRegionLabel('swe.polylite.xyz'), '瑞典')
  assert.equal(siteRegionLabel('HK.Polylite.XYZ'), '香港')
  assert.equal(siteRegionLabel('hk.polylite.xyz:3080'), '香港')
  assert.equal(siteRegionLabel('swe.polylite.xyz.'), '瑞典')
})

test('未知主机名不附加地区，保持基础标题', () => {
  for (const hostname of ['polylite.xyz', 'www.polylite.xyz', 'localhost', '127.0.0.1', '', null, undefined]) {
    assert.equal(siteRegionLabel(hostname), null)
    assert.equal(siteDocumentTitle(hostname), SITE_TITLE_BASE)
  }
})

test('标题为基础名加地区后缀', () => {
  assert.equal(siteDocumentTitle('hk.polylite.xyz'), 'Polylite · 香港')
  assert.equal(siteDocumentTitle('swe.polylite.xyz'), 'Polylite · 瑞典')
})

test('内联脚本可直接执行并按域名设置标签页标题', () => {
  assert.equal(runSiteTitleScript('hk.polylite.xyz'), 'Polylite · 香港')
  assert.equal(runSiteTitleScript('swe.polylite.xyz'), 'Polylite · 瑞典')
  assert.equal(runSiteTitleScript('hk.polylite.xyz:3080'), 'Polylite · 香港')
  assert.equal(runSiteTitleScript('localhost'), 'Polylite')
})

test('内联脚本保留映射表，便于直接核对地区标签', () => {
  const script = siteTitleScript()
  for (const [label, region] of Object.entries(SITE_REGION_BY_HOST_LABEL)) {
    assert.ok(script.includes(`"${label}":"${region}"`), `脚本缺少 ${label} -> ${region} 的映射`)
  }
})

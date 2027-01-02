"""Rank cities on the same 784 rolling rules as the seven-city study."""
from concurrent.futures import ProcessPoolExecutor
import json
from seven_profit import OUT, SOURCES, city, report, read, save

DEST = OUT.parent/'all_47_rolling_80_95'


def configs():
    result = []
    for region, base in SOURCES.items():
        for path in sorted((base/'cities').glob('[0-9]*'), key=lambda p:int(p.name)):
            info = json.loads((path/'summary.json').read_text())['city']
            assert info['id']==int(path.name)
            result.append(dict(city_id=info['id'], region=region, city=info['name_cn'],
                               timezone=info['timezone']))
    assert len(result)==len({c['city_id'] for c in result})==47
    return result


def run():
    with ProcessPoolExecutor(6) as pool:
        report(pool.map(city, configs()), DEST)


def write_report(tables):
    lines = ['# 47 城扫尾盘历史显示价代理收益排名', '',
             '按累计代理 USD 降序。星号标记原七城。各城归档日期及可判断天数不同，累计排名同时受到入场次数和每笔收益影响。三榜日期重叠，不应相加。', '',
             '青岛三榜均第一。洛杉矶在主榜第 6、扩大样本第 2、统一参数第 3。伦敦从第 8 降至第 43，新增 121 笔合计约 −8.51 USD。', '',
             '## 范围与口径', '',
             '2025-01-22 至 2026-10-20，亚洲 19 城、欧洲组 13 城、美洲 15 城。巴黎和纽约缺同口径分钟归档，未计入。详见[各城日期、时区及缺口](coverage.csv)。10,125 个归档城市日中，5,401 个可供所有候选比较。排除 4,640 个面板或回看缺口、44 个交易区间与目标日无重合、39 个无效实际闭市时间、1 个空价格序列。固定选定配置后，6,130 个城市日可判断，3,995 个未知。', '',
             '当地目标日零点或开盘后首个整分钟起每分钟复查，到次日零点与实际 closedTime 中较早者之前。唯一热门档当前显示价在入场下限至 95¢ 之间（含两端），同档前序各分钟及窗口内原始价格均达到底线。所有档位最近值不得超过 300 秒，信号前出现所需面板缺口即排除。历史归档请求粒度 1 分钟，允许跨日回看，校验唯一赢家。超上限继续等待。每规则每城日仅首次合格时投入名义 1 USD 并持有至结算，代理收益为 y/p−1。无法还原实际卖一、价差、深度、手续费或滑点。', '',
             '下限 80–95¢ 每 1¢。回看 15、30、45、60、90、120 分钟，底线 40–75¢ 每 5¢，另测无回看。每城 784 组，共 36,848 组。未搜索起始时刻。累计同值时优先短回看、低底线、低门槛。同一历史既用于选参也用于统计，历史排名不能外推。', '',
             '[逐城全网格](grid.csv) · [统一参数网格](uniform.csv) · [选定配置逐日记录](daily.csv) · [多口径对照](summary.csv)', '']
    for key, title in [('common','主榜 · 各城独立选参，共同可判断日'),
                       ('available','固定主榜参数，扩大至各自全部可判断日'),
                       ('uniform','同一参数排名 · 30 分钟 ≥65¢，入场 80–95¢')]:
        table = tables[key]
        n = sum(int(x['trades']) for x in table.values())
        losses = sum(int(x['losses']) for x in table.values())
        total = sum(float(x['total_usd']) for x in table.values())
        lines.extend([f'## {title}', '', f'[下载 CSV]({key}_rank.csv) · {n:,} 笔，{losses} 输，累计 {total:+.4f} USD，每笔 {total/n:+.4f} USD。', '',
                      '|排名|城市|回看分钟|底线¢|下限¢|可判断日|笔数|输单|胜率|累计 USD|每笔 USD|最大回撤 USD|扩大样本名次|',
                      '|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|'])
        for name,r in table.items():
            star = ' ★' if r['seven'] else ''
            floor = r['floor_c'] if int(r['minutes']) else '无'
            lines.append(f"|{r['rank']}|{name}{star}|{r['minutes']}|{floor}|{r['entry_c']}|{r['days']}|{r['trades']}|{r['losses']}|{r['win_pct']:.2f}%|{float(r['total_usd']):+.4f}|{float(r['mean_usd']):+.4f}|{float(r['drawdown_usd']):.3f}|{tables['available'][name]['rank']}|")
        lines.append('')
    lines.extend(['## 复查', '', '使用 Python 3.11 和 NumPy。在仓库根目录运行 `python3 scripts/weather_profit_47.py`，再运行 `python3 scripts/check_weather_profit_47.py`。回撤按各城市市场日顺序计算。专项离线研究未修改交易配置或注册标准前端网格。'])
    (DEST/'REPORT.md').write_text('\n'.join(lines)+'\n')


def rankings():
    from seven_profit import CITIES
    conf = {r['city']:r for r in configs()}
    coverage = {r['city']:r for r in read(DEST/'coverage.csv')}
    summary = read(DEST/'summary.csv')
    top = read(DEST/'uniform.csv')[0]
    keys = ['minutes','floor_c','entry_c']
    uniform = [r for r in read(DEST/'grid.csv') if all(r[k]==top[k] for k in keys)]
    tables = {}
    for label, values in [('common',[r for r in summary if r['scope']=='best']),
                          ('available',[r for r in summary if r['scope']=='best_available']),
                          ('uniform',uniform)]:
        table = {}
        for rank,r in enumerate(sorted(values,key=lambda r:-float(r['total_usd'])),1):
            city_name = r['city']
            c = conf[city_name]
            n, loss = int(r['trades']), int(r['losses'])
            table[city_name] = dict(rank=rank,city_id=c['city_id'],region=c['region'],seven=int(c['city_id'] in CITIES),
                               **{k:v for k,v in r.items() if k!='scope'}, win_pct=round(100*(n-loss)/n,3) if n else '',
                               archived=coverage[city_name]['archived'])
        assert len(table)==47
        tables[label] = table
    for label, table in tables.items():
        for name,row in table.items():
            for key,other in tables.items():
                if key!=label:
                    row[key+'_rank'] = other[name]['rank']
                    row[key+'_usd'] = other[name]['total_usd']
        save(label+'_rank.csv',list(table.values()),DEST)
    return tables


if __name__=='__main__':
    run()
    write_report(rankings())

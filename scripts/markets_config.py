"""
市场配置 - 与 next/config/markets.ts 保持同步
修改时请同时更新两个文件
"""

MARKETS = [
    {'id': 'NBA', 'name': 'NBA', 'tags': ['NBA'], 'priority': 10},
    {'id': 'NFL', 'name': 'NFL', 'tags': ['NFL'], 'priority': 10},
    {'id': 'CFB', 'name': 'CFB', 'tags': ['CFB'], 'priority': 10},
    {'id': 'NCAAB', 'name': 'NCAAB', 'tags': ['NCAA Basketball', 'NCAAB'], 'priority': 5},  # 优先级高于 NBA
    {'id': 'NHL', 'name': 'NHL', 'tags': ['NHL'], 'priority': 10},
    {'id': 'MLB', 'name': 'MLB', 'tags': ['MLB'], 'priority': 10},
    {'id': 'Soccer', 'name': 'Soccer', 'tags': ['Soccer', 'Football'], 'priority': 20},
    {'id': 'MMA', 'name': 'MMA', 'tags': ['MMA', 'UFC'], 'priority': 10},
    {'id': 'Boxing', 'name': 'Boxing', 'tags': ['Boxing'], 'priority': 10},
    {'id': 'Tennis', 'name': 'Tennis', 'tags': ['Tennis'], 'priority': 10},
    {'id': 'Golf', 'name': 'Golf', 'tags': ['Golf'], 'priority': 10},
    {'id': 'F1', 'name': 'F1', 'tags': ['F1', 'Formula 1'], 'priority': 10},
    {'id': 'Esports', 'name': 'Esports', 'tags': ['Esports', 'Gaming'], 'priority': 10},
]

# 按优先级排序
SORTED_MARKETS = sorted(MARKETS, key=lambda x: x['priority'])

def identify_market(tags: str) -> str:
    """从 tags 识别市场"""
    if not tags:
        return 'Other'
    for market in SORTED_MARKETS:
        if any(tag in tags for tag in market['tags']):
            return market['id']
    return 'Other'

def get_market_ids() -> list:
    """获取所有市场 ID"""
    return [m['id'] for m in MARKETS]

#!/usr/bin/env python3
"""重新计算所有用户的 Smart Score (V14 算法)
公式：Smart Score = 基础分 × 可信度因子 × Gini因子
- 基础分 = 近期PF得分(60) + 历史PF得分(40)
- 可信度因子 = f(样本数, 总投入) [0.95-1.05]
- Gini因子 = 1.05 - gini × 0.25 [0.85-1.05]
"""
import sqlite3
import math
from pathlib import Path
from datetime import datetime
from markets_config import identify_market

def calculate_gini(profits: list) -> float:
    """计算利润的基尼系数，0=均匀分布，1=完全集中"""
    profits = sorted([p for p in profits if p > 0])
    n = len(profits)
    if n < 2 or sum(profits) == 0:
        return 0
    cumsum = sum((i + 1) * p for i, p in enumerate(profits))
    return (2 * cumsum) / (n * sum(profits)) - (n + 1) / n

def get_trader_persona(score: float) -> tuple:
    """根据分数返回用户画像（6档）"""
    if score >= 70:
        return ('ELITE', '顶级玩家')
    elif score >= 55:
        return ('SHARP', '聪明钱')
    elif score >= 40:
        return ('SKILLED', '有效玩家')
    elif score >= 25:
        return ('AVERAGE', '普通玩家')
    elif score >= 10:
        return ('WEAK', '弱势玩家')
    else:
        return ('INVALID', '无效数据')

def calculate_pf_from_positions(positions: list) -> dict:
    """从持仓中计算PF（使用TOP80%）"""
    if len(positions) == 0:
        return {'pf': 1, 'heavy_count': 0, 'invested': 0, 'gain': 0, 'win_rate': 0}
    
    # 按投入金额排序
    sorted_pos = sorted(positions, key=lambda x: x['invested_usd'])
    
    # 计算20%分位数（取TOP80%）
    percentile_20_idx = int(len(sorted_pos) * 0.2)
    threshold = sorted_pos[percentile_20_idx]['invested_usd'] if percentile_20_idx < len(sorted_pos) else 0
    
    # 筛选TOP80%的重仓单
    heavy_trades = [p for p in positions if p['invested_usd'] >= threshold]
    heavy_count = len(heavy_trades)
    
    if heavy_count == 0:
        return {'pf': 1, 'heavy_count': 0, 'invested': 0, 'gain': 0, 'win_rate': 0}
    
    # 计算盈亏
    profit = sum(p['overall_gain_usd'] for p in heavy_trades if p['overall_gain_usd'] > 0)
    loss = abs(sum(p['overall_gain_usd'] for p in heavy_trades if p['overall_gain_usd'] < 0))
    pf = (profit + 1) / (loss + 1)
    
    # 统计
    invested = sum(p['invested_usd'] for p in heavy_trades)
    gain = profit - loss
    wins = len([p for p in heavy_trades if p['overall_gain_usd'] > 0])
    win_rate = wins / heavy_count if heavy_count > 0 else 0
    
    return {'pf': pf, 'heavy_count': heavy_count, 'invested': invested, 'gain': gain, 'win_rate': win_rate}

def calculate_pf_score(pf: float, max_score: float) -> float:
    """计算PF得分，PF≈2.5满分"""
    target_cap = 1.8
    log_val = min(math.log2(pf + 1), target_cap)
    return (log_val / target_cap) * max_score

def calculate_credibility_factor(market_sample_count: int, market_invested: float) -> float:
    """计算可信度因子 (0.3-1.0)，基于本市场数据"""
    # 边界处理：3单触底，50单满分
    clamped_sample = max(3, min(market_sample_count, 50))
    clamped_amount = max(100, min(market_invested, 50000))
    
    # 归一化到0-1
    sample_score = (math.log(clamped_sample) - math.log(3)) / (math.log(50) - math.log(3))
    amount_score = (math.log(clamped_amount) - math.log(100)) / (math.log(50000) - math.log(100))
    
    # 综合（样本70%, 金额30%）
    combined = sample_score * 0.7 + amount_score * 0.3
    
    # 映射到0.3-1.0
    return 0.3 + combined * 0.7

def calculate_gini_factor(gini: float) -> float:
    """计算Gini因子 (0.5-1.0)，增强惩罚集中度"""
    return max(0.5, 1.0 - gini * 0.5)

def calculate_scalping_factor(positions: list) -> tuple:
    """
    计算剥头皮因子 (0.3-1.0)
    检测两种情况：
    1. 套利检测：胜率 ≥ 60% 且 ROI < 20%（疑似套利账号）
    2. 剥头皮检测：胜率 ≥ 75% 且 ROI < 25%（高频小利润交易）
    """
    wins = [p for p in positions if p['overall_gain_usd'] > 0]
    if len(wins) < 5:
        return 1.0, 0.0
    
    win_rate = len(wins) / len(positions)
    total_win_invested = sum(p['invested_usd'] for p in wins)
    total_win_gain = sum(p['overall_gain_usd'] for p in wins)
    avg_win_roi = total_win_gain / total_win_invested if total_win_invested > 0 else 0
    
    # ========== 套利检测：胜率 ≥ 60% 且 ROI < 20% ==========
    if win_rate >= 0.6 and avg_win_roi < 0.20:
        factor = max(0.3, 0.3 + 0.7 * (avg_win_roi / 0.20))
        return round(factor, 3), avg_win_roi
    
    # ========== 剥头皮检测：胜率 ≥ 75% 且 ROI < 25% ==========
    # 低胜率不惩罚
    if win_rate < 0.75:
        return 1.0, avg_win_roi
    # ROI >= 25% 不惩罚
    if avg_win_roi >= 0.25:
        return 1.0, avg_win_roi
    # 高胜率 + 低ROI 惩罚
    factor = max(0.3, 0.3 + 0.7 * (avg_win_roi / 0.25))
    return round(factor, 3), avg_win_roi

def analyze_sports_trader_v14(recent_positions: list, history_positions: list) -> dict:
    """
    V14 Sports Smart Score 算法
    recent_positions: 近期持仓（limit50）
    history_positions: 历史全量持仓
    可信度因子基于本市场数据（0.3-1.0）
    """
    empty_result = {
        'score': 0, 'recent_pf': 0, 'history_pf': 0,
        'recent_pf_score': 0, 'history_pf_score': 0, 'base_score': 0,
        'credibility_factor': 1, 'gini': 0, 'gini_factor': 1,
        'scalping_factor': 1, 'avg_win_roi': 0,
        'sample_count': 0, 'heavy_trades_count': 0,
        'market_invested': 0, 'market_gain': 0, 'market_win_rate': 0
    }
    
    # 过滤小于 $10 的单子
    valid_recent = [p for p in recent_positions if (p['invested_usd'] or 0) >= 10]
    valid_history = [p for p in history_positions if (p['invested_usd'] or 0) >= 10]
    
    if len(valid_recent) < 3:
        empty_result['sample_count'] = len(valid_recent)
        return empty_result
    
    # ========== 基础分 (0-100) ==========
    # 近期PF（limit50的TOP80%）
    recent_stats = calculate_pf_from_positions(valid_recent[:50])
    recent_pf = recent_stats['pf']
    recent_pf_score = calculate_pf_score(recent_pf, 60)
    
    # 历史PF（全量的TOP80%）
    history_stats = calculate_pf_from_positions(valid_history) if valid_history else recent_stats
    history_pf = history_stats['pf']
    history_pf_score = calculate_pf_score(history_pf, 40)
    
    base_score = recent_pf_score + history_pf_score
    
    # ========== 可信度因子 (0.3-1.0) ==========
    # 基于本市场数据
    sample_count = len(valid_recent[:50])
    credibility_factor = calculate_credibility_factor(sample_count, recent_stats['invested'])
    
    # ========== Gini因子 (0.85-1.05) ==========
    profits = [p['overall_gain_usd'] for p in valid_recent[:50] if p['overall_gain_usd'] > 0]
    gini = calculate_gini(profits)
    gini_factor = calculate_gini_factor(gini)
    
    # ========== 剥头皮因子 (0.3-1.0) ==========
    scalping_factor, avg_win_roi = calculate_scalping_factor(valid_recent[:50])
    
    # ========== 最终得分 ==========
    final_score = min(100, base_score * credibility_factor * gini_factor * scalping_factor)
    
    return {
        'score': round(final_score, 1),
        'recent_pf': round(recent_pf, 2),
        'history_pf': round(history_pf, 2),
        'recent_pf_score': round(recent_pf_score, 1),
        'history_pf_score': round(history_pf_score, 1),
        'base_score': round(base_score, 1),
        'credibility_factor': round(credibility_factor, 3),
        'gini': round(gini, 2),
        'gini_factor': round(gini_factor, 3),
        'scalping_factor': scalping_factor,
        'avg_win_roi': round(avg_win_roi * 100, 2),  # 转为百分比
        'sample_count': len(valid_recent[:50]),
        'heavy_trades_count': recent_stats['heavy_count'],
        'market_invested': round(recent_stats['invested'], 2),
        'market_gain': round(recent_stats['gain'], 2),
        'market_win_rate': round(recent_stats['win_rate'] * 100, 1)
    }

def main():
    db_path = Path(__file__).parent.parent / 'poly_data.db'
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()
    
    # 获取所有用户画像
    cursor.execute("SELECT DISTINCT trader_id, trader_name FROM user_sports_profiles")
    traders = cursor.fetchall()
    print(f"📊 开始重新计算 {len(traders)} 个用户的 Smart Score (V14 算法)")
    
    updated_count = 0
    for trader in traders:
        trader_id = trader['trader_id']
        trader_name = trader['trader_name']
        
        # 获取该用户的所有【已结算】持仓 (current_value <= 2 视为已结算)
        cursor.execute("""
            SELECT event_id, tags, invested_usd, overall_gain_usd, current_value
            FROM user_positions
            WHERE trader_id = ? AND (current_value IS NULL OR current_value <= 2)
            ORDER BY event_time DESC
        """, (trader_id,))
        settled_positions = cursor.fetchall()
        if not settled_positions:
            continue
        
        # 按市场分组
        market_positions = {}
        for pos in settled_positions:
            market = identify_market(pos['tags'])
            if market not in market_positions:
                market_positions[market] = []
            market_positions[market].append({
                'invested_usd': pos['invested_usd'] or 0,
                'overall_gain_usd': pos['overall_gain_usd'] or 0
            })
        
        # 计算全平台总投入和总持仓数（已结算部分）
        total_invested = sum(p['invested_usd'] or 0 for p in settled_positions)
        total_positions = len(settled_positions)
        
        # 对每个市场重新计算
        for market, positions in market_positions.items():
            if len(positions) < 3:
                continue
            
            # 近期50条和全量历史
            recent_50 = positions[:50]
            history_all = positions
            
            # V14 算法计算（基于本市场数据）
            result = analyze_sports_trader_v14(recent_50, history_all)
            level, label = get_trader_persona(result['score'])
            
            # 市场统计
            market_invested = sum(p['invested_usd'] for p in positions)
            market_gain = sum(p['overall_gain_usd'] for p in positions)
            total_wins = len([p for p in positions if p['overall_gain_usd'] > 0])
            total_win_rate = round((total_wins / len(positions)) * 100, 1) if positions else 0
            
            now = datetime.utcnow().isoformat() + 'Z'
            
            # 更新数据库（V14字段）
            cursor.execute("""
                INSERT OR REPLACE INTO user_sports_profiles (
                    trader_id, market, trader_name, smart_score, smart_level, smart_label,
                    recent_pf, history_pf, recent_pf_score, history_pf_score, base_score,
                    credibility_factor, gini, gini_factor, scalping_factor, avg_win_roi,
                    sample_count, heavy_trades_count, market_positions_count, market_invested, market_gain, market_win_rate,
                    last_updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """, (
                trader_id, market, trader_name,
                result['score'], level, label,
                result['recent_pf'], result['history_pf'],
                result['recent_pf_score'], result['history_pf_score'], result['base_score'],
                result['credibility_factor'], result['gini'], result['gini_factor'],
                result['scalping_factor'], result['avg_win_roi'],
                result['sample_count'], result['heavy_trades_count'],
                len(positions), market_invested, market_gain, total_win_rate,
                now
            ))
            updated_count += 1
            
            if updated_count % 50 == 0:
                print(f"  已处理 {updated_count} 条记录...")
    
    conn.commit()
    conn.close()
    print(f"\n✅ 完成！共更新 {updated_count} 条用户画像")
    
    # 统计新的分布
    conn = sqlite3.connect(db_path)
    cursor = conn.cursor()
    cursor.execute("""
        SELECT smart_level, COUNT(*) as cnt, AVG(smart_score) as avg_score
        FROM user_sports_profiles
        GROUP BY smart_level
        ORDER BY avg_score DESC
    """)
    stats = cursor.fetchall()
    print(f"\n📈 新的等级分布：")
    for row in stats:
        print(f"  {row[0]}: {row[1]} 人, 平均分 {row[2]:.1f}")
    conn.close()

if __name__ == '__main__':
    main()

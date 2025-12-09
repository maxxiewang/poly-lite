"""
SQLite 数据库初始化
基于 Polymarket Analytics API
"""

import sqlite3
import sys
from pathlib import Path

# 数据库路径配置
DB_PATH = Path(__file__).parent.parent / "poly_data.db"

def init_database(drop_all: bool = False):
    """
    初始化 SQLite 数据库
    
    Args:
        drop_all: 是否先删除所有表（默认 False）
    """
    
    print("=" * 60)
    print("SQLite 数据库初始化")
    print(f"数据库路径: {DB_PATH}")
    if drop_all:
        print("⚠️  模式: 清空所有表并重建")
    else:
        print("模式: 仅创建不存在的表")
    print("=" * 60)
    
    conn = sqlite3.connect(str(DB_PATH))
    cursor = conn.cursor()
    
    try:
        # ============================================================
        # 0. 清空所有表（如果需要）
        # ============================================================
        if drop_all:
            print("\n🗑️  清空所有表...")
            
            # 获取所有表名
            cursor.execute("SELECT name FROM sqlite_master WHERE type='table'")
            tables = cursor.fetchall()
            
            if tables:
                print(f"  ├─ 发现 {len(tables)} 个表")
                for table in tables:
                    table_name = table[0]
                    if table_name != 'sqlite_sequence':  # 跳过系统表
                        cursor.execute(f"DROP TABLE IF EXISTS {table_name}")
                        print(f"  ├─ 删除表: {table_name}")
                print("  ✓ 所有表已清空")
            else:
                print("  ├─ 数据库为空，无需清空")
            
            conn.commit()
        
        # ============================================================
        # 1. 比赛事件表
        # ============================================================
        print("\n创建 events 表...")
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS events (
                event_id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                enddate TEXT,
                event_date TEXT,
                icon TEXT,
                tags TEXT,
                volume REAL DEFAULT 0,
                sport_type TEXT,
                is_sports_game INTEGER DEFAULT 0,
                first_fetched_at TEXT,
                last_updated_at TEXT,
                last_sync_at TEXT,
                sync_count INTEGER DEFAULT 0
            )
        """)
        
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_events_volume ON events(volume)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_events_is_sports ON events(is_sports_game)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_events_sport_type ON events(sport_type)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_events_date ON events(event_date)")
        print("  ✓ events 表创建成功")
        
        # ============================================================
        # 2. 比赛持仓表
        # ============================================================
        print("\n创建 event_positions 表...")
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS event_positions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                event_id TEXT NOT NULL,
                trader_id TEXT NOT NULL,
                trader_name TEXT,
                trader_tags TEXT,
                question TEXT,
                current_shares REAL,
                current_value REAL,
                invested_usd REAL,
                unrealized_gain_usd REAL,
                realized_gain_usd REAL,
                overall_gain_usd REAL,
                created_at TEXT,
                updated_at TEXT,
                UNIQUE(event_id, trader_id, question)
            )
        """)
        
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_event_pos_event ON event_positions(event_id)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_event_pos_trader ON event_positions(trader_id)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_event_pos_invested ON event_positions(invested_usd)")
        print("  ✓ event_positions 表创建成功")
        
        # ============================================================
        # 3. 用户画像表
        # ============================================================
        print("\n创建 user_profiles 表...")
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS user_profiles (
                trader_id TEXT PRIMARY KEY,
                trader_name TEXT,
                
                -- Dashboard 基础数据
                active_positions INTEGER DEFAULT 0,
                total_positions INTEGER DEFAULT 0,
                event_ct INTEGER DEFAULT 0,
                total_current_value REAL DEFAULT 0,
                win_amount REAL DEFAULT 0,
                loss_amount REAL DEFAULT 0,
                overall_gain REAL DEFAULT 0,
                win_count INTEGER DEFAULT 0,
                win_rate REAL DEFAULT 0,
                rank INTEGER,
                tag TEXT,
                tags TEXT,
                
                -- 套利检测
                arbitrage_level TEXT DEFAULT 'NORMAL',
                arbitrage_score REAL DEFAULT 0,
                arbitrage_reason TEXT,
                
                -- 时间戳
                last_updated_at TEXT
            )
        """)
        
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_user_prof_rank ON user_profiles(rank)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_user_prof_arbitrage ON user_profiles(arbitrage_level)")
        print("  ✓ user_profiles 表创建成功")
        
        # ============================================================
        # 4. 用户详细持仓表
        # ============================================================
        print("\n创建 user_positions 表...")
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS user_positions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                trader_id TEXT NOT NULL,
                event_id TEXT NOT NULL,
                event_title TEXT,
                question TEXT,
                tags TEXT,
                current_shares REAL,
                current_value REAL,
                invested_usd REAL,
                unrealized_gain_usd REAL,
                realized_gain_usd REAL,
                overall_gain_usd REAL,
                event_time TEXT,
                created_at TEXT,
                updated_at TEXT
            )
        """)
        
        # 检查并添加 event_time 字段（兼容旧表）
        cursor.execute("PRAGMA table_info(user_positions)")
        columns = [row[1] for row in cursor.fetchall()]
        if 'event_time' not in columns:
            print("  ├─ 添加 event_time 字段...")
            cursor.execute("ALTER TABLE user_positions ADD COLUMN event_time TEXT")
        
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_user_pos_trader ON user_positions(trader_id)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_user_pos_event ON user_positions(event_id)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_user_pos_event_time ON user_positions(trader_id, event_time DESC)")
        print("  ✓ user_positions 表创建成功")
        
        # ============================================================
        # 5. 用户市场统计表（预计算）
        # ============================================================
        print("\n创建 user_market_stats 表...")
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS user_market_stats (
                trader_id TEXT NOT NULL,
                market TEXT NOT NULL,
                position_count INTEGER DEFAULT 0,
                event_count INTEGER DEFAULT 0,
                total_invested REAL DEFAULT 0,
                total_gain REAL DEFAULT 0,
                roi REAL DEFAULT 0,
                win_count INTEGER DEFAULT 0,
                loss_count INTEGER DEFAULT 0,
                win_rate REAL DEFAULT 0,
                avg_position_size REAL DEFAULT 0,
                max_position REAL DEFAULT 0,
                total_win_amount REAL DEFAULT 0,
                total_loss_amount REAL DEFAULT 0,
                last_updated_at TEXT,
                
                -- V4 新增字段
                avg_buy_price REAL DEFAULT 0.5,
                std_position_size REAL DEFAULT 0,
                market_trust_score REAL DEFAULT 0,
                market_level TEXT DEFAULT 'Noise',
                pnl_score REAL DEFAULT 0,
                roi_score REAL DEFAULT 0,
                sample_score REAL DEFAULT 0,
                style_score REAL DEFAULT 0,
                
                PRIMARY KEY (trader_id, market)
            )
        """)
        
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_market_stats_market ON user_market_stats(market)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_market_stats_roi ON user_market_stats(roi)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_market_stats_trader ON user_market_stats(trader_id)")
        print("  ✓ user_market_stats 表创建成功")
        
        # ============================================================
        # 6. 用户 Sports 画像表（按市场细分）
        # ============================================================
        print("\n创建 user_sports_profiles 表...")
        
        # 检查旧表结构
        cursor.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='user_sports_profiles'")
        table_exists = cursor.fetchone() is not None
        
        if table_exists:
            # 检查是否有 market 字段（新结构）
            cursor.execute("PRAGMA table_info(user_sports_profiles)")
            columns = [row[1] for row in cursor.fetchall()]
            
            if 'market' not in columns:
                # 旧表结构，需要重建
                print("  ├─ 检测到旧表结构，重建为按市场分组...")
                cursor.execute("DROP TABLE IF EXISTS user_sports_profiles")
        
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS user_sports_profiles (
                trader_id TEXT NOT NULL,
                market TEXT NOT NULL,
                trader_name TEXT,
                
                -- V14 最终评分
                smart_score REAL DEFAULT 0,
                smart_level TEXT DEFAULT 'NOISE',
                smart_label TEXT DEFAULT '',
                
                -- V14 基础分组成
                recent_pf REAL DEFAULT 0,           -- 近期PF（limit50 TOP80%）
                history_pf REAL DEFAULT 0,          -- 历史PF（全量 TOP80%）
                recent_pf_score REAL DEFAULT 0,     -- 近期PF得分（满分60）
                history_pf_score REAL DEFAULT 0,    -- 历史PF得分（满分40）
                base_score REAL DEFAULT 0,          -- 基础分（满分100）
                
                -- V14 因子
                credibility_factor REAL DEFAULT 1,  -- 可信度因子（0.3-1.0）
                gini REAL DEFAULT 0,                -- Gini系数（0-1）
                gini_factor REAL DEFAULT 1,         -- Gini因子（0.85-1.05）
                scalping_factor REAL DEFAULT 1,     -- 剥头皮因子（0.3-1.0）
                avg_win_roi REAL DEFAULT 0,         -- 平均盈利ROI(%)
                
                -- 该市场统计数据
                sample_count INTEGER DEFAULT 0,     -- 该市场样本数（limit50）
                heavy_trades_count INTEGER DEFAULT 0, -- 重仓单数（TOP80%）
                market_positions_count INTEGER DEFAULT 0, -- 该市场总持仓数
                market_invested REAL DEFAULT 0,     -- 该市场总投入
                market_gain REAL DEFAULT 0,         -- 该市场总盈利
                market_win_rate REAL DEFAULT 0,     -- 该市场胜率
                
                -- 全平台数据（用于可信度计算）
                total_positions INTEGER DEFAULT 0,  -- 全平台总交易数
                total_invested REAL DEFAULT 0,      -- 全平台总投入
                
                -- 元数据
                created_at TEXT,
                last_updated_at TEXT,
                
                PRIMARY KEY (trader_id, market)
            )
        """)
        
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_sports_prof_trader ON user_sports_profiles(trader_id)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_sports_prof_market ON user_sports_profiles(market)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_sports_prof_score ON user_sports_profiles(smart_score)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_sports_prof_level ON user_sports_profiles(smart_level)")
        print("  ✓ user_sports_profiles 表创建成功")
        
        # ============================================================
        # 7. 同步日志表
        # ============================================================
        print("\n创建 sync_logs 表...")
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS sync_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                sync_type TEXT NOT NULL,
                target_id TEXT,
                status TEXT NOT NULL,
                records_count INTEGER DEFAULT 0,
                error_message TEXT,
                duration_ms INTEGER,
                created_at TEXT
            )
        """)
        
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_sync_logs_type ON sync_logs(sync_type)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_sync_logs_created ON sync_logs(created_at)")
        print("  ✓ sync_logs 表创建成功")
        
        # ============================================================
        # 8. 事件信息缓存表（新增）
        # ============================================================
        print("\n创建 event_info 表...")
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS event_info (
                event_id TEXT PRIMARY KEY,
                title TEXT,
                end_date TEXT,
                start_date TEXT,
                tags TEXT,
                volume REAL DEFAULT 0,
                icon TEXT,
                created_at TEXT,
                updated_at TEXT
            )
        """)
        
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_event_info_end_date ON event_info(end_date)")
        print("  ✓ event_info 表创建成功")
        
        # ============================================================
        # 9. 排行榜快照表
        # ============================================================
        print("\n创建 leaderboard_snapshots 表...")
        cursor.execute("""
            CREATE TABLE IF NOT EXISTS leaderboard_snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                category TEXT NOT NULL,
                trader_id TEXT NOT NULL,
                trader_name TEXT,
                rank INTEGER,
                tag TEXT,
                trader_tags TEXT,
                active_positions INTEGER DEFAULT 0,
                total_positions INTEGER DEFAULT 0,
                event_ct INTEGER DEFAULT 0,
                win_count INTEGER DEFAULT 0,
                win_rate REAL DEFAULT 0,
                win_amount REAL DEFAULT 0,
                loss_amount REAL DEFAULT 0,
                overall_gain REAL DEFAULT 0,
                total_current_value REAL DEFAULT 0,
                snapshot_at TEXT NOT NULL,
                created_at TEXT DEFAULT (datetime('now')),
                UNIQUE(category, trader_id, snapshot_at)
            )
        """)
        
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_lb_category ON leaderboard_snapshots(category)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_lb_trader ON leaderboard_snapshots(trader_id)")
        cursor.execute("CREATE INDEX IF NOT EXISTS idx_lb_snapshot ON leaderboard_snapshots(snapshot_at)")
        print("  ✓ leaderboard_snapshots 表创建成功")
        
        conn.commit()
        
        # ============================================================
        # 9. 验证表结构
        # ============================================================
        print("\n📊 验证表结构...")
        cursor.execute("SELECT name FROM sqlite_master WHERE type='table'")
        tables = cursor.fetchall()
        
        print(f"\n当前数据库中的表（共 {len(tables)} 个）:")
        for table in tables:
            cursor.execute(f"SELECT COUNT(*) FROM {table[0]}")
            count = cursor.fetchone()[0]
            print(f"  ✓ {table[0]}: {count} 条记录")
        
        print("\n" + "=" * 60)
        print("✅ SQLite 数据库初始化完成")
        print("=" * 60)
        
    except Exception as e:
        print(f"\n❌ 初始化失败: {e}")
        conn.rollback()
        raise
    finally:
        conn.close()


if __name__ == "__main__":
    import argparse
    
    parser = argparse.ArgumentParser(
        description='SQLite 数据库初始化脚本',
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
使用示例:
  # 1. 首次初始化（仅创建不存在的表）
  python init_sqlite_db.py
  
  # 2. 清空所有数据并重建（需要确认）
  python init_sqlite_db.py --drop-all
  
  # 3. 清空所有数据并重建（跳过确认）
  python init_sqlite_db.py --drop-all --force
  
  # 4. 快捷方式：重置数据库（推荐用于开发环境）
  python init_sqlite_db.py --reset
        """
    )
    
    # 互斥参数组
    group = parser.add_mutually_exclusive_group()
    group.add_argument(
        '--drop-all',
        action='store_true',
        help='删除所有表并重建（⚠️ 会清空所有数据）'
    )
    group.add_argument(
        '--reset',
        action='store_true',
        help='重置数据库（等同于 --drop-all --force，推荐用于开发环境）'
    )
    
    parser.add_argument(
        '--force',
        action='store_true',
        help='强制执行，跳过确认提示'
    )
    
    args = parser.parse_args()
    
    # --reset 是 --drop-all --force 的快捷方式
    if args.reset:
        args.drop_all = True
        args.force = True
        print("\n🔄 使用快捷模式：重置数据库")
    
    # 如果要清空所有表，需要二次确认（除非使用 --force 或 --reset）
    if args.drop_all and not args.force:
        print("\n" + "=" * 60)
        print("⚠️  警告：此操作将删除所有表和数据！")
        print("=" * 60)
        print(f"数据库路径: {DB_PATH}")
        print("\n这将清空以下数据：")
        print("  • events (比赛数据)")
        print("  • event_positions (持仓数据)")
        print("  • user_profiles (用户基础画像)")
        print("  • user_positions (用户持仓)")
        print("  • user_sports_profiles (用户 Sports 画像)")
        print("  • user_market_stats (市场统计)")
        print("  • 其他所有表")
        print("\n")
        confirm = input("确认继续？(输入 'YES' 确认): ")
        if confirm != 'YES':
            print("❌ 操作已取消")
            sys.exit(0)
    
    init_database(drop_all=args.drop_all)

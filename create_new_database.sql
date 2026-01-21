-- event_info definition

CREATE TABLE event_info (
                event_id TEXT PRIMARY KEY,
                title TEXT,
                slug TEXT DEFAULT '',
                end_date TEXT,
                start_date TEXT,
                start_time TEXT,
                tags TEXT,
                volume REAL DEFAULT 0,
                icon TEXT,
                created_at TEXT,
                updated_at TEXT
            );

CREATE INDEX idx_event_info_end_date ON event_info(end_date);

-- event_positions definition

CREATE TABLE event_positions (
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
            );

CREATE INDEX idx_event_pos_event ON event_positions(event_id);
CREATE INDEX idx_event_pos_trader ON event_positions(trader_id);
CREATE INDEX idx_event_pos_invested ON event_positions(invested_usd);

-- events definition

CREATE TABLE events (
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
            );

CREATE INDEX idx_events_volume ON events(volume);
CREATE INDEX idx_events_is_sports ON events(is_sports_game);
CREATE INDEX idx_events_sport_type ON events(sport_type);
CREATE INDEX idx_events_date ON events(event_date);

-- leaderboard_snapshots definition

CREATE TABLE leaderboard_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL,           -- Soccer, NBA, NFL 等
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
    snapshot_at TEXT NOT NULL,        -- 快照时间
    created_at TEXT DEFAULT (datetime('now')),
    UNIQUE(category, trader_id, snapshot_at)
);

CREATE INDEX idx_lb_category ON leaderboard_snapshots(category);
CREATE INDEX idx_lb_trader ON leaderboard_snapshots(trader_id);
CREATE INDEX idx_lb_snapshot ON leaderboard_snapshots(snapshot_at);

-- llm_logs definition

CREATE TABLE "llm_logs" (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id TEXT NOT NULL,
  event_title TEXT NOT NULL,
  system_prompt TEXT NOT NULL,
  user_prompt TEXT NOT NULL,
  response TEXT NOT NULL,
  parsed_result TEXT NOT NULL,
  recommend INTEGER NOT NULL DEFAULT 0,
  direction TEXT,
  market_type TEXT,
  confidence INTEGER NOT NULL DEFAULT 0,
  analysis_summary TEXT,
  risk_warning TEXT,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now', '+8 hours'))
, model_name TEXT NOT NULL DEFAULT 'unknown', reasoning TEXT);

CREATE INDEX idx_llm_logs_event ON llm_logs(event_id);
CREATE INDEX idx_llm_logs_created ON llm_logs(created_at);
CREATE INDEX idx_llm_logs_recommend ON llm_logs(recommend);

-- scheduler_logs definition

CREATE TABLE scheduler_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  status TEXT NOT NULL,
  message TEXT NOT NULL,
  details TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX idx_scheduler_logs_type_timestamp ON scheduler_logs(type, timestamp DESC);

-- user_market_stats definition

CREATE TABLE user_market_stats (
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
            );

CREATE INDEX idx_market_stats_market ON user_market_stats(market);
CREATE INDEX idx_market_stats_roi ON user_market_stats(roi);
CREATE INDEX idx_market_stats_trader ON user_market_stats(trader_id);

-- user_positions definition

CREATE TABLE user_positions (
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
            );

CREATE INDEX idx_user_pos_trader ON user_positions(trader_id);
CREATE INDEX idx_user_pos_event ON user_positions(event_id);
CREATE INDEX idx_user_pos_event_time ON user_positions(trader_id, event_time DESC);

-- user_profiles definition

CREATE TABLE user_profiles (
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
            );

CREATE INDEX idx_user_prof_rank ON user_profiles(rank);
CREATE INDEX idx_user_prof_arbitrage ON user_profiles(arbitrage_level);

-- user_sports_profiles definition

CREATE TABLE user_sports_profiles (
    trader_id TEXT NOT NULL,
    market TEXT NOT NULL,
    trader_name TEXT,
    
    -- V14 最终评分
    smart_score REAL DEFAULT 0,
    smart_level TEXT DEFAULT 'NOISE',
    smart_label TEXT DEFAULT '',
    
    -- V14 基础分组成
    recent_pf REAL DEFAULT 0,
    history_pf REAL DEFAULT 0,
    recent_pf_score REAL DEFAULT 0,
    history_pf_score REAL DEFAULT 0,
    base_score REAL DEFAULT 0,
    
    -- V14 因子
    credibility_factor REAL DEFAULT 1,
    gini REAL DEFAULT 0,
    gini_factor REAL DEFAULT 1,
    
    -- 该市场统计数据
    sample_count INTEGER DEFAULT 0,
    heavy_trades_count INTEGER DEFAULT 0,
    market_positions_count INTEGER DEFAULT 0,
    market_invested REAL DEFAULT 0,
    market_gain REAL DEFAULT 0,
    market_win_rate REAL DEFAULT 0,
    
    -- 全平台数据
    total_positions INTEGER DEFAULT 0,
    total_invested REAL DEFAULT 0,
    
    created_at TEXT,
    last_updated_at TEXT, scalping_factor REAL DEFAULT 1, avg_win_roi REAL DEFAULT 0,
    PRIMARY KEY (trader_id, market)
);

CREATE INDEX idx_sports_prof_trader ON user_sports_profiles(trader_id);
CREATE INDEX idx_sports_prof_market ON user_sports_profiles(market);
CREATE INDEX idx_sports_prof_score ON user_sports_profiles(smart_score);
CREATE INDEX idx_sports_prof_level ON user_sports_profiles(smart_level);
@echo off
REM Poly-Lite 快速启动脚本 (Windows)
REM 适合新电脑快速部署

echo ============================================================
echo Poly-Lite 快速启动
echo ============================================================

REM 1. 检查 Python
echo.
echo 1. 检查 Python...
python --version >nul 2>&1
if %errorlevel% neq 0 (
    echo   X 未找到 Python，请先安装 Python 3.8+
    pause
    exit /b 1
)
for /f "tokens=*" %%i in ('python --version') do set PYTHON_VERSION=%%i
echo   √ %PYTHON_VERSION%

REM 2. 检查 Node.js
echo.
echo 2. 检查 Node.js...
node --version >nul 2>&1
if %errorlevel% neq 0 (
    echo   X 未找到 Node.js，请先安装 Node.js 16+
    pause
    exit /b 1
)
for /f "tokens=*" %%i in ('node --version') do set NODE_VERSION=%%i
echo   √ Node.js %NODE_VERSION%

REM 3. 安装 Python 依赖（如果需要）
echo.
echo 3. 检查 Python 依赖...
if exist requirements.txt (
    echo   ├─ 安装 Python 依赖...
    pip install -r requirements.txt -q
    echo   √ Python 依赖安装完成
) else (
    echo   ├─ 未找到 requirements.txt，跳过
)

REM 4. 安装 Node.js 依赖
echo.
echo 4. 检查 Node.js 依赖...
if not exist next\node_modules (
    echo   ├─ 安装 Node.js 依赖...
    cd next
    call npm install
    cd ..
    echo   √ Node.js 依赖安装完成
) else (
    echo   √ Node.js 依赖已安装
)

REM 5. 初始化数据库
echo.
echo 5. 初始化数据库...
set /p RESET_DB="是否需要清空数据库？(y/N): "
if /i "%RESET_DB%"=="y" (
    python next\init_sqlite_db.py --drop-all --force
) else (
    python next\init_sqlite_db.py
)

REM 6. 完成
echo.
echo ============================================================
echo √ 初始化完成！
echo ============================================================
echo.
echo 下一步：
echo   1. 启动开发服务器: cd next ^&^& npm run dev
echo   2. 访问: http://localhost:3000
echo   3. 测试: python backend\tmp\test_event_time_enricher.py
echo.
pause

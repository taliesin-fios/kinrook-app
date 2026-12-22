@echo off
REM KinRook Kiosk Launcher
REM Starts Microsoft Edge in fullscreen kiosk mode pointing at the local KinRook
REM server on port 5173 (npm run kiosk - see the Task Scheduler task for npm).
REM
REM Waits until that server answers: it builds at login first, and Edge in kiosk
REM mode shows its error page and never retries if it opens too early.

set /a WAITED=0
:waitforserver
curl --silent --output NUL --max-time 2 http://localhost:5173/ && goto serverready
set /a WAITED+=2
if %WAITED% GEQ 180 goto serverready
timeout /t 2 /nobreak >NUL
goto waitforserver
:serverready

set EDGE="C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"

REM Fallback to the 64-bit path if 32-bit not found
if not exist %EDGE% (
    set EDGE="C:\Program Files\Microsoft\Edge\Application\msedge.exe"
)

start "" %EDGE% ^
    --kiosk http://localhost:5173 ^
    --edge-kiosk-type=fullscreen ^
    --no-first-run ^
    --disable-infobars ^
    --disable-session-crashed-bubble ^
    --disable-features=TranslateUI ^
    --hide-crash-restore-bubble ^
    --user-data-dir="%LOCALAPPDATA%\KinRookKiosk"

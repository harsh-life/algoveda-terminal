@echo off
REM Daily news, sentiment and signal pipeline. Writes to the Supabase project in .env.
cd /d "%~dp0"
if not exist logs mkdir logs
for /f %%d in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd"') do set TODAY=%%d
powershell -NoProfile -Command "& { npm run pulse | Tee-Object -FilePath 'logs\%TODAY%.log' -Append; exit $LASTEXITCODE }"
set EXITCODE=%ERRORLEVEL%
echo Exit code %EXITCODE%. Log: logs\%TODAY%.log
pause
exit /b %EXITCODE%

@echo off
rem Weekly forward test of the GPU model (Saturdays). Log: state\weekly_picks.log
cd /d "%~dp0.."
set ALGOVEDA_DATA=data_bhav
set PYTHONPATH=research_py
set PYTHONIOENCODING=utf-8
python -u -m quant.weekly_picks > state\weekly_picks.log 2>&1

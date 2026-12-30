@echo off
rem Before 9:00: records the shares the intraday model expects to fall. No order is placed.
cd /d "%~dp0.."
set PYTHONPATH=research_py
set PYTHONIOENCODING=utf-8
python -u -W ignore -m quant.morning >> state\morning.log 2>&1

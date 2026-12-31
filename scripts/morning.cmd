@echo off
rem Before 9:00: records the shares the intraday model expects to fall. No order is placed.
cd /d "%~dp0.."
set PYTHONPATH=research_py
set PYTHONIOENCODING=utf-8
python -u -W ignore -m quant.morning >> state\morning.log 2>&1
rem then waits and records the 9:00-9:10 pre-open prices
node --import tsx src\jobs\preopen.ts >> state\morning.log 2>&1
rem last, because they take a quarter of an hour and the orders do not use them
python -u -W ignore -m quant.morning risk >> state\morning.log 2>&1

@echo off
rem Once: scores the predictions of 30 December in docs\notes.
cd /d "%~dp0.."
set PYTHONPATH=research_py
set PYTHONIOENCODING=utf-8
python -u -W ignore -m quant.note_check >> state\note_check.log 2>&1

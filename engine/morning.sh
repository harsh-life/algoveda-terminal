#!/bin/sh
# The phone's copy of scripts/morning.cmd: the model's picks before 9:00, the pre-open prices, then the slow part.
cd "$(dirname "$0")/.."
export PYTHONPATH=research_py PYTHONIOENCODING=utf-8
python -u -W ignore -m quant.morning
node --import tsx src/jobs/preopen.ts
python -u -W ignore -m quant.morning risk

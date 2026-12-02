@echo off
cd /d "%~dp0"
python -m pip install -q -r requirements.txt
python drone_show.py --export show.mp4 %*
pause

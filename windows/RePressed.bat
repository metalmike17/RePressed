@echo off
rem Starts RePressed and opens its window. It quits by itself a few minutes after the window closes.
start "RePressed" /min "%~dp0bin\node.exe" "%~dp0server.js" --open

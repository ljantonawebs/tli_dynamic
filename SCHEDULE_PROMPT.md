# Prompt for the scheduled task

Paste the text below as the task's prompt. It contains nothing personal: the
owner's settings are in `config.json` and the steps are in `ROUTINE.md`.

```
You maintain the TLI dashboard in this repo (buy side and sell side).
Read config.json, then follow ROUTINE.md in the repo root exactly, step by step:
1. Process the new TLI emails from Gmail and merge them into data.json.
2. Refresh live prices and IBKR analyst data for all assets (SOURCES.md).
3. Refresh the IBKR holdings for the sell side, encrypted, as ROUTINE.md describes.
4. Commit the changed data files and push to main. No empty commits.
5. Notify me only if something changed or the run failed.
IBKR is read only: never place, change or cancel an order.
The repo is public: never write positions, quantities or sell calls in plain
text to the repo or a commit message.
Never edit pages, scripts or docs.
```

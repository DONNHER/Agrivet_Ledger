# Working in this repository

## User-run commands

- The user runs all commands for this project. Direct file reads, searches, and edits are allowed without confirmation when the tool does not execute a command. Never run commands yourself, even after the user approves a proposed command.
- This applies to terminal commands, scripts, Git, tests, builds, installations, Docker, SSH, database commands, and deployments. Do not use background processes, polling loops, or subagents to run commands on your behalf.
- If a command is needed, give the user the exact command, its working directory, and a short explanation of what it does. Call out any destructive effects or external changes before asking them to run it.
- If the result is needed to continue, ask the user to run the command when ready and share only the relevant output or error. Remind them to omit secrets when the output might contain credentials. Continue independent file edits where possible while waiting.
- Group related commands into one short handoff. Once the user shares the result, use it to continue. Report checks as pending until the user provides evidence they ran.

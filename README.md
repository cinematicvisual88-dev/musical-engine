# usage-meter

A mod for Claude Code (the desktop app's Code tab and the terminal) that shows
your usage in two places.

**A line above the prompt:**

```
Session 23.5% · resets in 2h 14m   Week 8% · resets in 5d 11h   Chat 182,825 / 1M tokens · cached for 42m
```

**A "Usage" card beside the chat** (a small widget in the desktop app; in a
terminal, type `/usage-meter` to open it):

```
Session: 23.5% · resets in 2h 14m
█████░░░░░░░░░░░░░░░
Week: 8% · resets in 5d 11h
██░░░░░░░░░░░░░░░░░░
Chat: 182,825 / 1M tokens
Cache: cached for 42m
```

- **Session**: share of the 5-hour session limit used, and when it resets.
- **Week**: share of the 7-day limit used, and when it resets.
- Any other limit window the account reports (a per-model weekly limit, for
  example) gets a row of its own, under the name Claude gives it.
- **Chat**: tokens in this chat's context window out of the model's maximum,
  as Claude's last response counted them.
- **Cache**: how long this chat's prompt cache still lasts.
- Green under 50%, yellow from 50 to 80%, red over 80%.
- Refreshes by itself: after every turn, whenever a limit moves a point, and
  every 30 seconds for the countdowns.

Every figure is one Claude itself reports (`$.session.usage()`); nothing is
estimated. A figure that is not reported shows as `n/a`, and a dim line names
the missing source. The limits are reported only on a Claude subscription plan,
and only once Claude has answered at least once in the session. Claude Code
reports no "messages left" count and no cost in credits, so neither is shown.

It draws only in Claude Code sessions. The app's own left sidebar, the title
bar above a chat and the regular Chat tab are not places a mod can draw in.

## Install

Needs Claude Code 2.1.335 or newer (mods are an early-access feature).

In the Claude desktop app: click **+** next to the prompt box, then
**Plugins**, then **Add marketplace** with `cinematicvisual88-dev/usage-meter`,
then **Add plugin**.

At the prompt of a terminal session:

```
/plugin install usage-meter --marketplace cinematicvisual88-dev/usage-meter
```

From a shell:

```bash
claude plugin install usage-meter --marketplace cinematicvisual88-dev/usage-meter
```

This repository is private: it installs only for people who can read it on
GitHub and whose computer already holds a git sign-in for github.com (an SSH
key, or `gh auth login` then `gh auth setup-git`). The install never asks for
one.

Then start a new Claude Code session.

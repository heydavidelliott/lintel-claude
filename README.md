# Lintel for Claude Code

Fix the issues in a [Lintel](https://heylintel.com) accessibility report in your own
code, with Claude Code.

Lintel tests a whole site against WCAG 2.2 A and AA and tells you where each problem
is fixed on your platform. This plugin takes the next step in your code: it finds the
template that renders each failing element, drafts the change for you to approve, and
re-checks the page.

## What you need

- [Claude Code](https://claude.com/claude-code).
- A full (unlocked) Lintel report. In the report's menu, choose **Download data (JSON)**.
- The site's code on your machine: a theme, templates or components.
- Optional, to re-check pages locally: Playwright and axe in the project
  (`npm install -D playwright @axe-core/playwright && npx playwright install chromium`).

## Install

In Claude Code:

    /plugin marketplace add heydavidelliott/lintel-claude
    /plugin install lintel@lintel

## Use

Open Claude Code in the site's code folder and ask:

> Fix the issues in this Lintel report: ~/Downloads/example.com-2026-12-11.json

Claude then:

1. Lists the report's issues and suggests an order: issues on most pages first (one
   template fix clears them all), then by impact.
2. For each issue, reads the report's fix and your platform's steps, and finds the
   template file most likely to render the failing elements.
3. Shows you the change and **waits for your approval** before editing anything.
4. Re-checks the page with axe, if the site runs locally.

When content lives in your CMS rather than your code (alt text, link text typed into
pages), it gives you the report's steps for your platform instead of editing code.

When you're done, run a re-test in Lintel for a new dated report showing what got
fixed. A full report includes one free re-test within 30 days.

## Privacy

The plugin sends nothing to Lintel. It reads the report file and your code on your
machine, and your own Claude Code session does the work, as for any other task.

## What it isn't

Automated testing finds only part of the accessibility problems a site can have.
Nothing this plugin does shows that a site meets WCAG; a person still needs to check
what automated rules can't (Lintel's report lists those).

## Tools

The plugin's MCP server (`lintel/server`, no dependencies) gives Claude four tools:
`open_report`, `get_issue`, `trace_issue` and `check_page`. The workflow is in
`lintel/skills/fix/SKILL.md`.

## License

MIT

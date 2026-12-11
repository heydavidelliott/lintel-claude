---
name: fix
description: Fix the issues in a Lintel accessibility report in this site's code. Use when the user has a Lintel report (or its downloaded data JSON) and wants the accessibility issues it lists fixed, traced to templates, or re-checked.
---

# Fix a Lintel report

The person has a Lintel accessibility report for a site whose code is on this
machine. Help them fix its issues in the right place, one change at a time, with
their approval for each.

## 1. Open the report

You need the report's full data. In Lintel, the full (unlocked) report's menu has
**Download data (JSON)**; the Lintel CLI writes `results.json.gz` beside each report.
If the person hasn't given a path, ask for it. Then call `open_report`.

If the file is refused as not a report's data, the report is probably still a
preview: the full report has to be unlocked in Lintel first.

## 2. Agree on what to fix

Check that the working directory is the site's code (a theme, templates, components).
Summarize the issues and suggest an order:

1. Issues on most pages (shared templates): one fix clears many pages.
2. Then by impact: critical, serious, moderate, minor.
3. Issues marked LIKELY are heuristics. Look at each example yourself and skip any
   that aren't real problems; say which you skipped and why.

Let the person choose where to start.

## 3. For each issue

1. `get_issue` for the fix, the platform's own place to fix it, and the failing HTML.
2. `trace_issue` to find the template. Open the file and confirm it really renders
   the element before changing it.
3. If nothing in the code matches, the content probably lives in the CMS (alt text,
   link text, headings typed into pages). Give the person the report's platform steps
   instead of editing code, and don't invent menu paths the report doesn't give.
4. Draft the smallest change that fixes the cause, in the theme or template:
   - Use real HTML first (a `<button>`, a `<label>`, alt text) before ARIA.
   - Never hide content, add an overlay or a script that patches the page at
     runtime, or suppress the check.
   - Color contrast: the report's "Why" line gives the colors and the ratio needed.
     Keep the brand's look (a darker or lighter shade of the same color) and state the
     new ratio.
5. **Show the change and wait for the person's approval before editing.** One issue
   at a time. Don't commit or push unless asked.

## 4. Re-check

If the site runs locally, call `check_page` on an affected page's local address with
the issue's id. Report plainly what no longer fails and what still does. Keyboard
(`kb-*`) and content (`content-*`) issues come from Lintel's own checks and can't be
re-checked here.

When the person is done, suggest a **re-test in Lintel**: a new dated report that
shows what got fixed, what's new and what's still open. A bought full report
includes one free re-test within 30 days.

## Wording

Never say the site is "compliant", "accessible" or "WCAG conformant", or that a fix
removes legal risk. Automated checks find only part of the problems. Say what was
tested: "axe no longer finds this on /about".

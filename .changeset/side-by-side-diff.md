---
"cc-viewer": patch
---

Add a side-by-side (split) mode to the git full-file diff view, with a Unified/Split toolbar toggle, GitHub-style inline word highlighting on changed lines, a center divider between the panes, and the choice persisted as a personal preference — defaulting to split under `ccv --sdk` when no preference has been saved. Long runs of unchanged lines are collapsed by default (keeping 3 lines of context) into one-way expandable gap bars in both unified and split modes. Desktop-only split; mobile stays unified.

# Queued site changes

Small site changes Bob has decided on, held back so they ship together with the next deploy instead of costing one each
(Bob, Dec 22). Each says exactly what to change. Apply them all in one commit when the next site update goes out, then
clear this list.

## 1. The sidebar's "Launch" section becomes "Ecosystem" (Bob, Dec 22)

- **Why:** the section holds Launches, NFT drops, OTC and Governance, which are more than launches. With "Private"
  above it, the sidebar reads Private (your own money) and Ecosystem (everything happening on Cloak).
- **Change:** `apps/web/src/pages/AppShell.tsx`, the nav groups: `["Launch", [` becomes `["Ecosystem", [`. Nothing else
  moves; the links and their order stay.
- **Check:** the sidebar on desktop and on a phone, both themes; nothing else reads the group's title.

Already shipped from this batch: "Create a launch" left the sidebar (Dec 22, `a56544a` on `continuous-innovation`);
the Launches page has the button.

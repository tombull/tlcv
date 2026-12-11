---
title: Premature Multi-Region Active-Active Rewrite
kind: failure
roleIds:
  - 2015-northstar
dateFuzzy: "Around 2018"
tags:
  - anti-cv
  - distributed-systems
  - lessons-learned
needsRefinement: true
---

Spent 6 months building active-active database replication for a resilience requirement that turned out to be hypothetical; rolled back after operational complexity outpaced team bandwidth.

## Lesson

Verify the actual business cost of 5 minutes of regional failover before paying the permanent tax of distributed consensus.

## Notes to Refine

- Confirm exact quarter in 2018 and approximate engineering hours spent.
- Add the simplified warm-standby architecture we shipped instead.

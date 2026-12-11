---
title: Premature Multi-Continent Active-Active Sprocket Rewrite
kind: failure
roleIds:
  - 2015-pretend-media
dateFuzzy: "Around 2018"
tags:
  - anti-cv
  - distributed-gizmos
  - lessons-learned
needsRefinement: true
---

Spent 6 imaginary months building active-active widget replication for a resilience requirement that turned out to be hypothetical; rolled back after operational complexity outpaced team bandwidth.

## Lesson

Verify the actual business cost of 5 minutes of failover before paying the permanent tax of distributed consensus.

## Notes to Refine

- Confirm exact quarter in 2018 and approximate imaginary engineering hours spent.
- Add the simplified warm-standby sprocket architecture we shipped instead.

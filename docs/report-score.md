# The run score

Every report opens with one number from 0 to 100, a grade in plain words, and a **Fix these first** list. It is worked out the same way for every app, so runs of different apps, or of two versions of one app, can be compared.

| Part | Share | What it measures |
| --- | --- | --- |
| Tasks done | 60% | For each task residents tried (sign up, check out, book an appointment...), the share of tries that worked. Every task counts the same, so a rarely used task that always fails still pulls the score down. |
| No errors | 25% | Share of all API calls that worked. |
| Speed | 15% | Share of answers within 1 second. Answers taking 1 to 3 seconds count half; slower ones count nothing. |

When an adapter reports no tasks, the score uses errors (60%) and speed (40%) only.

**A task that often fails holds the score down.** If any task fails more than 1 try in 10, the score is at most 74. If any task fails half the time or more, it is at most 49. The report says which task did it.

| Score | Grade |
| --- | --- |
| 90-100 | Ready |
| 75-89 | Good, with problems |
| 50-74 | Needs work |
| 0-49 | Not ready |

**Fix these first** lists the biggest problems: each task and step where tries failed, with the most common error, biggest first. Slow answers come last, because a slow answer still worked.

The score is not part of the result fingerprint ([repeatable-runs.md](repeatable-runs.md)), because response times change from run to run. The tasks and errors behind it do not.

## For adapter authors

Journey tests (`defineAppTest`) report tasks automatically: one task per journey. A hand-written adapter returns `tasks` from `report()`, each `{ name, tried, finished, stuckAt?, topError?, failures? }` (see `TaskResult` in `src/integration/adapter.ts`). The e-health adapter reports symptom-check accuracy, booking, cancelling, vitals, refills and doctor visits.

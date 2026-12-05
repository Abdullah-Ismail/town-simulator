# User groups: residents that fit the app

A shop has shoppers with budgets. A training app has learners with goals. A ride app has drivers and riders. A clinic app has patients. In a journey test, `users` says who the app is for, and each resident in a group gets details that fit it.

```ts
export default function ({ defineAppTest, USER_TYPES, staff }: TownTesterKit) {
  return defineAppTest({
    // ...
    users: [USER_TYPES.shopper, USER_TYPES.parent, staff('shop')],
    journeys: [
      { name: 'Weekly shop', for: ['shopper'], perDay: 0.3, async run(a) {
          const budget = Number(a.details.budget);      // in a.details.currency
          // ...
      } },
      { name: 'Restock shelves', for: ['staff'], perDay: 1, async run(a) { /* ... */ } },
    ],
  });
}
```

- Only residents in at least one group use the app (and still only if they are eligible, adopt it and read one of its languages).
- `for: [...]` limits a journey to some groups.
- `a.types` lists a resident's groups, `a.is('parent')` checks one, and `a.details` holds the details of all their groups.
- A resident can be in several groups, such as a parent who is also a shopper.
- Details are seeded, so the same seed gives the same budgets and goals.

## Ready-made groups

| Group | Who | Details |
| --- | --- | --- |
| `shopper` | adults 18+ | `budget` per shopping trip (about a fifth of household income over 8 trips), `currency`, `householdSize`, `pays` (cash or card; mostly cash in Iraq) |
| `student` | pupils and university students | `level` (primary, secondary, university), `year`, `studyMinutesPerDay` |
| `learner` | 16 to 64 | `goal` (new skill, promotion, certificate, find a job...), `level`, `minutesPerDay` |
| `patient` | chronic condition, 60+, or ill now | `conditions`, `regularMedicine`, `elderly` |
| `parent` | adults with children under 18 at home | `childrenAges` |
| `driver` | about 45% of working adults 21-69 | `vehicle` (car, van, motorbike), `rating` |
| `customer` | anyone 16+ | none |
| `staff(...occupations)` | residents with those jobs, e.g. `staff('doctor', 'nurse')` | `role` |

Your own group is an object `{ id, label, who: (r, town) => boolean, details?: (r, rng, town) => ({...}) }`. `town` gives the household (`town.household(r)`), income (`town.monthlyIncome(r)`) and currency.

## Money

Budgets come from household income in the town profile's currency: US dollars in the generic town, Iraqi dinars in the Iraq town (an assumption anchored to the average wage; see [calibration.md](calibration.md)). Convert if the app uses another currency.

## In the report

"How users felt" adds a table per user group (users, tries, worked, success, rating, gave up), and the findings name the group that had the hardest time.

# Town profiles: which places the town can be

A **town profile** makes the same simulator behave like a real place: who lives there, family sizes, ages, the working week, opening hours, jobs, illness, money, languages, internet use and weather. Pick one with `?profile=<id>` in the browser or `--profile <id>` on the command line. Any app test (shop, training, e-health...) can run in any profile, so you can see how an app does with people from different countries.

The town is **generic by default**. The other three are **optional worked examples** of real places (code in `src/sim/profiles/examples/`), each calibrated with sources. To add your own country or city, see [add-your-place.md](add-your-place.md).

| Profile | Place | Week | Language | Money | Detailed notes |
| --- | --- | --- | --- | --- | --- |
| `generic` (default) | Neutral town, not a real country | Mon-Fri | English | USD | none (not calibrated) |
| `iraq` | Neighbourhood in a central Iraqi city (Babil) | Sun-Thu | Arabic | IQD | [calibration.md](calibration.md) |
| `erbil` | Neighbourhood in Erbil, Kurdistan Region of Iraq | Sun-Thu | Kurdish (Sorani), many also read Arabic | IQD | below |
| `turkey` | Mid-sized town in central Turkey | Mon-Fri | Turkish | TRY | below |

```bash
npm run calibrate -- --profile turkey --towns 400    # generated towns vs. the targets below
npm run sim -- --profile erbil --days 14
http://localhost:5173/?profile=turkey&month=1
```

## Internet use (all profiles)

Each profile can say what share of people use the internet, by age and sex (`online` in the profile). Residents who are offline **never use any app**, and the report says how many were left out, because an app for a whole country has to reach them some other way (a family member, a desk, SMS or a phone line). Internet use is drawn from its own random stream, so adding it changed nothing else about existing towns: same people, jobs and illnesses as before.

| Profile | Target | Generated towns |
| --- | --- | --- |
| `iraq`, `erbil` | 81.7% of the whole population (DataReportal, Digital 2025: Iraq [1]) | 81.1% (Iraq), 82.4% (Erbil) |
| `turkey` | 88.8% of ages 16-74; 46.9% of ages 65-74 (TurkStat ICT survey 2024 [6], [7]) | 89.4% of ages 16-74 |
| `generic` | everyone online | everyone online |

The split by age (children and the elderly less often online) is an **assumption** in every profile. No Kurdistan-only figure was found, so Erbil uses the national Iraqi one.

## Erbil (Kurdistan Region of Iraq)

Built on the Iraq profile: same Sunday-Thursday week, opening hours, staffing, dual practice, seasons and chronic disease rates (the 2015 STEPS survey covered the Kurdistan Region too). What changes:

| Measure | Target (source) | Generated towns (400) | Status |
| --- | --- | --- | --- |
| Household size | 4.3 (2024 census, Kurdistan Region [2]) | 4.51 | Tuned, a little high |
| Aged under 15 | 31.9% [2] | 30.1% | Tuned |
| Aged 65+ | 4.4% [2] | 3.4% | Tuned, a little low |
| Labour force participation, men / women 15+ | 75.4% / 18.6% (KRSO LFS 2021, Erbil [3]) | 74.8% / 18.4% | Tuned |
| Unemployment, men / women | 14.7% / 30.1% [3] | 15.6% / 25.2% | Tuned |
| Hypertension / diabetes, adults | 36.2% / 14.0% (Iraq STEPS 2015) | 36.4% / 14.1% | Shared with Iraq |

- **Public sector**: 38.4% of jobs in the Region in 2021, down from 50.5% in 2012 [3]. The town's hospital, clinic, school and police jobs are public, so only 35% of the remaining office jobs are.
- **Names**: common Kurdish first and family names (illustrative, not from a register).
- **Languages** (assumption): about 92% Kurds, who read Kurdish (Sorani); most older Kurds also read Arabic, fewer younger ones (35% under 30, 75% over 50); about 8% read Arabic only (Arab residents and displaced families). English as in the Iraq profile. Good for testing an app's Kurdish screens.
- **Weather** (assumption, looks only): wetter and cooler than central Iraq, with about three times the winter rain and fewer dust storms; average temperatures 7 °C in January to 35 °C in July.
- **Not modelled**: the Kurdistan Region's own Ministry of Health and its facility names and hours, which may differ from federal Iraq.

## Turkey

A separate profile with a Monday-Friday week, family health centres (Aile Sağlığı Merkezi) as the first stop, a state hospital, a private polyclinic open on Saturdays and single-shift schools.

| Measure | Target (source) | Generated towns (400) | Status |
| --- | --- | --- | --- |
| Household size | 3.08 (TurkStat 2025 [4]) | 2.94 | Tuned, a little low |
| One-person homes | 20.5%, a third of them elderly, 73.5% of those women [4] | same shares | Sourced |
| Aged under 15 | about 21% (25.5% are 0-17 [5]; under 15 estimated as 15/18 of that) | 20.9% | Tuned |
| Aged 65+ | 10.6% (TurkStat 2024 [6]) | 11.6% | Tuned |
| Hypertension, adults | 31.4% (TURDEP-II, ages 20+, 2010 [8]) | 31.6% | Tuned |
| Diabetes, adults | 16.5% [8] | 16.7% | Tuned |
| Labour force participation, men / women 15+ | 71.2% / 35.8% (TurkStat 2023 [9]) | 69.7% / 37.7% | Tuned |
| Unemployment, men / women | 7.1% / 11.8% (TurkStat 2024 [10]) | 6.8% / 9.7% | Tuned |

- **Families**: nuclear families 62.7% and extended families 13.5% of homes [4]; the split between couples with and without children and single parents is an assumption. One or two children is most common (fertility 1.48 in 2024).
- **Money** (TRY a month, take-home): the 2025 net minimum wage is 22,104 TL [11]; the other incomes (doctor 110,000, teacher and nurse 50,000, office 35,000, pension 17,000...) are **assumptions** around it.
- **Languages** (assumption): everyone reads Turkish; English is commoner among the young; about 3% also read Arabic (Syrian families under temporary protection).
- **Daily rhythm, hours, waits, seasons, retirement at 60** and the share of public office jobs are **assumptions**.
- **Weather** (assumption, looks only): a central Anatolian climate, about 0 °C in January and 24 °C in July, rain in winter and spring, dry summers.

## Adding a profile for another place

1. Run `npm run new-profile -- --name "Your place"` (see [add-your-place.md](add-your-place.md)), or copy the closest example in `src/sim/profiles/examples/` (for another Iraqi city, reuse `iraqiTown()` the way `erbil.ts` does).
2. Fill in household shapes, age structure, chronic disease rates, the working week and hours, jobs, money, languages, internet use and climate, each with a source or marked as an assumption.
3. Run `npm run calibrate -- --profile <id> --towns 400` and tune until the towns land near the targets; add a test in `tests/profiles.test.ts`.
4. Add a section here with the targets, results and sources.

## Sources

1. DataReportal, "Digital 2025: Iraq" (internet users 38.0 million, 81.7% of the population, January 2025): https://datareportal.com/reports/digital-2025-iraq
2. Kurdistan24, "Kurdistan Region accounts for 14% of Iraq's population, census shows", 25 Nov 2024 (preliminary 2024 census: 6.37 million people, 4.3 per household, 31.9% under 15, 4.4% aged 65+): https://www.kurdistan24.net/en/story/812393
3. Kurdistan Region Statistics Office, Labour Force Survey Report, Kurdistan Region of Iraq 2021 (Executive Summary and Table 2): https://krso.gov.krd/content/upload/1/root/labour-force-survey-report-kurdistan-region-of-iraq-2021.pdf
4. Bianet, "Average household size in Turkey drops as single-person homes rise" (TurkStat address-based registration data, 2025): https://bianet.org/haber/average-household-size-in-turkey-drops-as-single-person-homes-rise-319595
5. Daily Sabah, "Children make up 25% of Türkiye's population in 2024: TurkStat": https://www.dailysabah.com/turkiye/children-make-up-25-of-turkiyes-population-in-2024-turkstat/news
6. Hürriyet Daily News, "Türkiye's elderly population continues to grow: TÜİK" (65+ 10.6% in 2024; internet use of ages 65-74 46.9%): https://hurriyetdailynews.com/turkiyes-elderly-population-continues-to-grow-tuik-206842
7. Hürriyet Daily News, "Internet usage in Türkiye reaches 89 pct: Survey" (TurkStat ICT survey 2024: 88.8% of ages 16-74, men 92.2%, women 85.4%): https://hurriyetdailynews.com/internet-usage-in-turkiye-reaches-89-pct-survey-200004
8. Satman I. et al. "Twelve-year trends in the prevalence and risk factors of diabetes and prediabetes in Turkish adults" (TURDEP-II, 26,499 adults 20+, 2010). Eur J Epidemiol 2013;28:169-180: https://pmc.ncbi.nlm.nih.gov/articles/PMC3604592
9. Daily Sabah, "TurkStat data highlights rising female participation in workforce" (2023: women 35.8%, men 71.2%): https://www.dailysabah.com/turkiye/turkstat-data-highlights-rising-female-participation-in-workforce/news
10. Hürriyet Daily News, "Türkiye's jobless rate in 2024 hit 12-year low of 8.7 percent" (men 7.1%, women 11.8%): https://hurriyetdailynews.com/turkiyes-jobless-rate-in-2024-hit-12-year-low-of-8-7-percent-207125
11. Turkish Ministry of Labour and Social Security, "The New Minimum Wage to be Applied in 2025 was Determined as 22 Thousand 104 Lira", 24 Dec 2024: https://csgb.gov.tr/en/news/24-12-2024/

Figures were collected in December 2026. Most are from news reports of official statistics; where possible, replace them with the original TurkStat, KRSO and Ministry publications.

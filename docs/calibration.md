# Calibration: the Iraqi town profile

The town can run as different real places through **town profiles** (`src/sim/profiles/`). The `iraq` profile makes the town behave like a neighbourhood in an Iraqi city, so results from the e-health adapter can be shown to Iraq's Ministry of Health as evidence grounded in Iraqi data, not in a generic Western town.

This page lists every figure the profile uses, where it comes from, and what is an assumption. It is written so a reviewer at the Ministry can check each number.

```bash
npm run sim -- --profile iraq --days 14 --month 1     # headless run, starting 1 January
npm run calibrate -- --profile iraq --towns 400       # compare generated towns with the targets below
npm run calibrate -- --profile iraq --season-days 14  # add illness counts by start month
npm run bridge -- --adapter ehealth --days 14         # e-health runs use the Iraq profile by default
```

In the browser: `http://localhost:5173/?profile=iraq&month=9`.

![The town under the Iraq profile](screenshot-iraq.png)

## How to read this

- **Sourced** means the number is taken directly from the cited source.
- **Tuned** means a model parameter was adjusted until the generated towns match a sourced number. The sourced target and the result are both shown.
- **Assumption** means no public figure was found. These are the first things to replace with Ministry of Health data.

Every value is in `src/sim/profiles/iraq.ts` next to a comment that points back here.

## Result: generated towns vs. real targets

Averages over 400 generated towns of 100 residents (`npm run calibrate -- --profile iraq --towns 400`):

| Measure | Iraq (source) | Generated towns | Status |
| --- | --- | --- | --- |
| Average household size | 5.3 (census 2024 [1]) | 5.32 | Tuned |
| Aged under 15 | 36.1% (census 2024 [1]) | 35.7% | Tuned |
| Aged 65+ | 3.7% (census 2024 [1]) | 3.4% | Tuned |
| Hypertension, adults 18+ | 36.2% (STEPS 2015 [3]) | 36.4% | Tuned |
| Type 2 diabetes, adults 18+ | 14.0% (STEPS 2015 [3]) | 14.0% | Tuned |
| Labour force participation, men 15+ | 68% (LFS 2021 [5]) | 70.9% | Tuned, see note |
| Labour force participation, women 15+ | 10.6% (LFS 2021 [5]) | 13.1% | Tuned, see note |
| Unemployment, men | 14.7% (LFS 2021 [5]) | 15.0% | Tuned |
| Unemployment, women | 28.2% (LFS 2021 [5]) | 2.6% | Off, see note |

`tests/profiles.test.ts` fails if the population, hypertension or diabetes figures drift outside a tolerance band around the targets.

**Note on jobs.** A town of 100 needs at least one doctor, nurse, teacher and police officer per facility to work at all, which is far more health staff per person than Iraq has (see "Staffing" below). These jobs are always filled first, so the labour figures for the rest of the town were tuned so that the whole town lands near the national rates. Women's labour force participation is slightly high and women's unemployment far too low because, in a town of 100, only about four women are in the labour force, and the fixed facility jobs fill most of those places. This does not affect health results, but say so if the job mix is presented.

## Population

| Figure | Value | Source | How it is used |
| --- | --- | --- | --- |
| Population | 45,407,895 (preliminary) / 46,118,793 (detailed results, Feb 2025) | [1], [2] | Context only |
| Age 0-14 / 15-64 / 65+ | 36.1% / 60.2% / 3.7% | [1] | Target for household generator |
| Average household size | 5.3 | [1] | Target for household generator |
| Female-headed households | 11.33% | [1] | 11% of homes are a mother with her children |
| Sex ratio | 50.1% male, 49.8% female | [1] | Children are 51% boys |
| Total fertility rate | 3.22 (2024) | [2] | Shapes number of children per family |
| Life expectancy | 73.2 years | [2] | Context only |
| Urban share | 70.3% | [1] | The town is modelled as an urban neighbourhood |

Household types (all **tuned** to the census targets): 11% mother with children; 4% older couple whose children have left (half with one unmarried adult child); 3% newly married couple; 82% married couple with 2-7 births one to four years apart, where children over 25 have left home, 20% also house an unmarried adult sibling of a parent, and 30% of younger families house one or two grandparents.

"Elderly" starts at 60 in this profile (65 is only 3.7% of people, and 60 is used as the retirement age, see Assumptions).

## Chronic conditions

| Figure | Value | Source |
| --- | --- | --- |
| Hypertension, adults 18+ (SBP ≥140 or DBP ≥90 or on medication) | 36.2% | Iraq STEPS 2015 (MoH with WHO), as analysed in [3] |
| Type 2 diabetes, adults 18+ (fasting glucose ≥7.0 mmol/L or on treatment) | 14.0% | [3] |
| Raised blood pressure, adults 18+ (WHO estimate) | 19% (2015) | WHO NCD country profile [4] |
| Raised blood glucose, adults 18+ (WHO estimate) | 13% (2014) | [4] |
| Physical inactivity, adults 18+ | 50% (men 37%, women 64%), 2016 | [4] |
| Obesity, adults 18+ | 27% (WHO 2016) [4]; 33.9% (STEPS 2015) [3] | Context only |
| NCDs share of all deaths | 55% (2016) | [4] |

The profile uses the STEPS survey figures (36.2% and 14.0%) because they come from Iraq's own national survey with measured blood pressure and glucose. WHO's 19% for raised blood pressure uses a narrower definition (it does not count people whose pressure is controlled by medication), which is why it is lower.

The source gives national totals only, not rates by age. The age bands are an **assumption**, tuned to the totals above:

| Age | Hypertension | Diabetes |
| --- | --- | --- |
| 18-29 | 16% | 5% |
| 30-44 | 41% | 13% |
| 45-59 | 67% | 30% |
| 60+ | 79% | 38% |

Diabetes is 5% more likely for women and 5% less for men (**assumption**, small). Asthma: no national prevalence was found, so 5% at any age is an **assumption**.

Physical inactivity sets the mean "activeness" trait, which drives sport and fitness: 0.5 for men, 0.33 for women, 0.3 from age 60, 0.65 for children (**mapped** from the WHO inactivity split; the generic town uses 0.5 for all adults).

## Working week and hours

| Figure | Value | Source |
| --- | --- | --- |
| Weekend | Friday and Saturday | [7] |
| Government working week | Sunday to Thursday | Follows from the weekend [7]; Sunday confirmed as a school and work day [10] |
| Typical government day | 8:00 to 15:00 | [8] |
| Summer hours | One hour shorter in June-August; governors may close offices at 50 °C | [8] (not modelled yet) |
| Private sector | Up to 48 hours a week, six days, Friday the usual rest day | Labour Law No. 37 of 2015, as summarised in [9] |

How the town uses them:

| Place | Hours | Days | Basis |
| --- | --- | --- | --- |
| Government offices (Government Directorate, Municipality Offices) | Staff 8:00-15:00 | Sun-Thu | Sourced [7], [8] |
| Al-Noor PHC Centre (public primary health care) | 8:00-15:00 | Sun-Thu | Government hours [8]; **assumption** that PHC follows them. Many centres may close earlier in practice. |
| Doctors' Private Clinics (*iyadat*) | 16:00-21:30 | Sat-Thu | **Assumption** based on dual practice [6] |
| Al-Salam General Hospital | 24 hours | Every day | Standard |
| School (two shifts in one building) | Morning 8:00-12:30, afternoon 12:30-17:00 | Sun-Thu | Shifts sourced [11]; times are an **assumption** |
| Private Business Centre | 8:30-17:30, staff 8 hours | Sat-Thu | [9] |
| Market, tea house, restaurant, sports club | Late opening (to 23:00-midnight) | Every day | **Assumption** |

Sim days are labelled with real weekdays and months. When the e-health adapter runs, the town's day 1 uses the same weekday and month as the app's calendar, so Fridays, clinic days and seasons line up with the bookings.

## Health workforce and facilities

| Figure | Value | Source |
| --- | --- | --- |
| Doctors | 9.72 per 10,000 (2021) | WHO, cited in [12] |
| Nurses and midwives | 24.4 per 10,000 (2021) | [12] |
| Pharmacists | 4.9 per 10,000 | [12] |
| Hospital beds | 13.8 per 10,000 [13]; 1.2 per 1,000 [12] | Context |
| Primary health centres | 2,765 (7.2 per 100,000) [13]; 2,805 [12] | Catchment below |
| Public hospitals | 281 [13]; 295 public and 155 private [12] | Context |
| People per PHC centre | about 13,400 | Derived: population [13] ÷ 2,765 centres |
| Dual practice | Public doctors spend 3-4 hours a day in the public sector, the rest mostly in private practice (Kurdistan Region, 2013) | RAND [6] |
| Waits | "Waiting lists are long"; specialist appointments in public clinics "may take weeks" | [12] |
| Out-of-pocket spending | About 70% of health spending | [12] |
| Health insurance | No public insurance for the general population | [12] |

**Staffing.** At 9.72 doctors per 10,000, a real slice of 100 people would have 0.1 doctors. The town's PHC centre and hospital therefore stand for the facilities that serve a whole catchment (about 13,400 people per PHC centre), and the 100 residents are a sample of the patients they serve. The town has three hospital doctors, one PHC doctor, four nurses and two doctors who also work in the private evening clinic (the PHC doctor and the hospital's morning specialist, reflecting dual practice [6]).

**Waits.** Because the clinics serve a much larger catchment than the 100 residents, the waiting room time is set directly: 30-120 minutes at the PHC centre and 20-90 minutes at the private clinic, before a 25-50 minute consultation (**assumption**, guided by [12]; no national wait-time figure was found). The hospital is open 24 hours.

## Seasons

Background illness rates follow monthly multipliers, normalised so the yearly total stays the same; only the timing moves.

| Illness | Pattern | Source |
| --- | --- | --- |
| Influenza | Winter. Peaks in late November-December and in March (sentinel surveillance, Nov 2021-May 2022) | Radhi et al. 2023 [14]; also [15] |
| Acute diarrhoea ("stomach bug" in the sim) | Rises from July, peaks in September with water contamination | Health and WASH cluster cholera preparedness plan [16] |
| Common cold | Milder version of the flu curve | **Assumption** |
| Food poisoning | Higher in the summer heat | **Assumption** |

Multipliers (Jan to Dec):

| Illness | J | F | M | A | M | J | J | A | S | O | N | D |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Flu | 2.0 | 1.6 | 1.8 | 0.6 | 0.3 | 0.2 | 0.2 | 0.2 | 0.3 | 0.7 | 1.8 | 2.3 |
| Cold | 1.6 | 1.4 | 1.3 | 0.9 | 0.7 | 0.6 | 0.6 | 0.6 | 0.7 | 1.0 | 1.4 | 1.6 |
| Diarrhoea | 0.5 | 0.5 | 0.6 | 0.7 | 0.9 | 1.2 | 1.8 | 2.2 | 2.6 | 1.6 | 0.8 | 0.6 |
| Food poisoning | 0.6 | 0.6 | 0.7 | 0.9 | 1.1 | 1.4 | 1.6 | 1.7 | 1.5 | 1.1 | 0.8 | 0.6 |

The shapes follow the sources; the exact heights are **tuned** by eye, as no source gives monthly incidence ratios. The surveillance study [15] reports an influenza-like-illness season of about 7 weeks in 2023-24 and an epidemic threshold of 4,513 cases, which could be used to set the height of the flu peak.

Two-week runs from each month (10 towns each) give 105 flu cases in January vs. 2 in June, and 35 diarrhoea cases in September vs. 5 in January.

## Daily rhythm (assumptions)

No survey data was used for these; they reflect common practice and should be checked:

- The main meal is after the government day, around 14:30-15:30; dinner around 19:30-21:00.
- Adults sleep around 23:30 to 6:30.
- Retirement at 60.
- University students: the town has no university, so young adults who study have no fixed daytime place.
- Public sector share of remaining office jobs: 60% public, 40% private.

## Languages (assumption)

Used by app tests to find residents an app's languages leave out (`languages` in an app test). Not calibrated: Babil is overwhelmingly Arabic-speaking, so about 97% read Arabic only or Arabic plus English and about 3% read Kurdish and Arabic. Reading English is commoner among younger and more tech-savvy residents (about 25% of teenagers, up to about 50% of tech-savvy adults under 40, about 5% over 60). Replace with survey data when available.

## Internet use

Residents who do not use the internet never use an app. DataReportal (Digital 2025: Iraq) puts internet users at 81.7% of the whole population. Generated towns: 81.1% (89% of ages 16-74). The split by age is an **assumption**: about 40% of under-6s (through a parent's phone), 85% of 6-12s, 95% of teenagers, 96% of adults under 40, 88% at 40-59 and 55% at 60+, women 5% less often than men. See [profiles.md](profiles.md#internet-use-all-profiles).

## Weather (assumption, looks only)

The browser town shows clear skies, clouds, rain and dust storms, and a temperature under the clock. Weather changes in 6-hour spells drawn from monthly chances and the seed. It does **not** change what residents do, so it has no effect on health figures or app test results.

Central Iraq (Babil / Hillah) is modelled as: rain only from about October to May, most in December and January, none from June to September; dust storms most often from March to July; average temperatures from about 10 °C in January to 35 °C in July and August, with afternoons about 5 °C warmer and nights about 5 °C cooler. These follow the general climate of central Iraq (hot desert climate, winter rain, spring and early-summer dust storms) but the chances per spell are **assumptions**, not measured station data. Replace with Iraqi Meteorological Organization monthly figures (rain days, dust days, mean temperature for Hillah) when available.

## Income (assumption)

Used by app tests for budgets (`details.budget` for shoppers). Monthly personal income by occupation, in IQD: doctor 2,000,000; police 900,000; nurse 800,000; teacher and office 750,000; shop, trainer and retired (pension) 500,000; barista 400,000; homemakers, students and the unemployed none of their own. Anchored to an average monthly wage of about $567, roughly 740,000 IQD ([Shafaq News](https://shafaq.com/en/Economy/Iraq-s-567-monthly-wage-trails-living-costs-nearly-threefold)), and the 350,000 IQD minimum wage. Not calibrated by occupation; replace with COSIT survey data when available.

## What is not modelled yet

- Summer working hours and heat-related illness (heat stress is a real summer burden in Iraq).
- Pharmacies and self-medication, which are a common first step in Iraq.
- Going straight to a hospital emergency department instead of a PHC centre.
- Children out of school (an estimated two million in 2024 [11]).
- Regional differences beyond the `erbil` profile (see [profiles.md](profiles.md)); the Kurdistan Region also has its own Ministry of Health.

## What would make this stronger

The most valuable data the Ministry of Health could share, in order:

1. PHC centre opening hours and patients seen per doctor per day (replaces the wait-time assumption).
2. Monthly outpatient visits by diagnosis (replaces the seasonal heights and background rates).
3. Hypertension and diabetes prevalence by age band (replaces the age-band assumption).
4. Share of first visits that go to a PHC centre, a private clinic, a hospital emergency department or a pharmacy.

## Sources

1. Iraq 2024 census, preliminary results announced 25 November 2024. Iraq Business News, "Iraqi Census: Key Findings", 26 Nov 2024: https://www.iraq-businessnews.com/2024/11/26/iraqi-census-key-findings/ ; Shafaq News, 26 Nov 2024: https://shafaq.com/en/Report/Iraq-s-first-nationwide-census-in-decades-uncovers-population-growth-and-demographic-shifts
2. Wikipedia, "Demographics of Iraq" (detailed census results, 24 Feb 2025; fertility and life expectancy): https://en.wikipedia.org/wiki/Demographics_of_Iraq
3. Peltzer K., Pengpid S. "Overweight and Obesity among Adults in Iraq: Prevalence and Correlates from a National Survey in 2015." IJERPH 2021;18(8):4198. Iraq STEPS 2015, 3,916 adults 18+: https://pmc.ncbi.nlm.nih.gov/articles/PMC8071354 . Survey record (MoH Iraq and Kurdistan Region MoH, fieldwork Aug-Dec 2015): https://extranet.who.int/ncdsmicrodata/index.php/catalog/420/study-description
4. WHO, Noncommunicable Diseases Country Profile: Iraq (2018): https://cdn.who.int/media/docs/default-source/country-profiles/ncds/irq_en.pdf
5. Iraq Labour Force Survey 2021 (Central Statistical Organization and ILO), UN Iraq press release, 5 July 2022: https://iraq.un.org/en/node/189013
6. RAND, "Health Sector Reform in the Kurdistan Region - Iraq" (RR-1658, 2017): https://www.rand.org/pubs/research_reports/RR1658.html
7. The National, "When is the weekend in the Arab world?": https://www.thenationalnews.com/mena/2021/12/07/when-is-the-weekend-in-the-arab-world
8. Rudaw, "Iraq reduces working hours due to high temperatures", 22 June 2024: https://manage.rudaw.net/english/middleeast/iraq/22062024
9. Playroll, "Working Hours and Overtime in Iraq": https://www.playroll.com/working-hours/iraq ; Rivermate, Iraq working hours: https://www.rivermate.com/guides/iraq/working-hours
10. Shafaq News, "Iraq confirms Sunday as school day", 12 April 2025: https://shafaq.com/en/Iraq/After-wave-of-teacher-protests-Iraq-confirms-Sunday-as-school-day
11. Jummar, "Why double shifts and overcrowding in schools won't end in Iraq", 16 Jan 2025 (16,600 buildings for 26,000 schools): https://jummar.media/en/7461 ; EUAA, Access to education: https://www.euaa.europa.eu/country-origin-information-report/277-access-education
12. UK Home Office, Country Policy and Information Note: medical and healthcare issues, Iraq (August 2024): https://www.gov.uk/government/publications/iraq-country-policy-and-information-notes/country-policy-and-information-note-medical-and-healthcare-issues-iraq-august-2024-accessible
13. WHO EMRO, Iraq health system strengthening: https://www.emro.who.int/iraq/priority-areas/health-system-strengthening.html
14. Radhi A.H., Ibrahim Z.H., Alhilifi R. Influenza surveillance in Iraq, Nov 2021-May 2022. Influenza Other Respir Viruses 2023;17(4):e13134: https://pmc.ncbi.nlm.nih.gov/articles/PMC10123395
15. Khaleel H. et al. "Identify future epidemic threshold and intensity for influenza-like illness in Iraq by using the moving epidemic method." IJID Regions 2024;10:126-131: https://spiral.imperial.ac.uk/entities/publication/41d87bc6-7554-4989-be52-dac3779adcfc
16. Iraq Health and WASH Cluster, Acute Diarrheal Disease (including Cholera) Preparedness and Response Plan: https://reliefweb.int/report/iraq/iraq-health-and-wash-cluster-acute-diarrheal-disease-including-cholera-preparedness-and

Figures were collected in December 2026. Sources [1], [7], [9] and [12] are secondary reports; where possible, replace them with the original Ministry of Planning and Ministry of Health publications.

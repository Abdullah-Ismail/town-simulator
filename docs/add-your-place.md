# Add your own country or city

The town is **generic by default**: a neutral place that belongs to no country. If your app is for people somewhere specific, give the town a **profile** so its residents live like people there: family sizes, ages, the working week, opening hours, jobs, income, languages, internet use, illness and weather.

## 1. Create the file

```bash
npm run new-profile -- --name "Lagos, Nigeria"            # writes profiles/lagos-nigeria.ts
npm run new-profile -- --name "Lagos" --out ../my-app/town-test/lagos.ts   # or keep it next to your app
```

The file starts as a copy of the generic town with **TODO** notes on the parts most worth changing. You only change what is different where you live.

## 2. Fill in what you know

Start with the things that change how people use apps:

| Part | What it is | Where to find data |
| --- | --- | --- |
| `restDays`, `buildings` hours | The weekend and when places are open | Government and labour ministry sites |
| `online` | Share of people on the internet, by age | National ICT survey, [DataReportal](https://datareportal.com/reports) |
| `languages` | Which languages people read | Census, language surveys |
| `money` | Monthly income by job, in your currency | Wage survey, minimum wage |
| `household` | Family shapes and ages | Census (household size, share under 15 and over 65) |
| `chronic` | Long-term illness (blood pressure, diabetes) | WHO STEPS survey, national health survey |
| `assignJobs` | Who works and where | Labour force survey |
| `season`, `climate` | When illness peaks, the weather | Health ministry surveillance, weather service |

Write the source next to each number, or mark it as an assumption. That way anyone can check it, and you know what to replace first when better data arrives.

## 3. Check it

```bash
npm run sim -- --profile profiles/lagos-nigeria.ts --days 7          # does the town run?
npm run calibrate -- --profile profiles/lagos-nigeria.ts --towns 200 # household size, ages, illness, work, internet use
```

Compare the calibrate output with your sources and adjust until the numbers are close.

## 4. Test an app with it

```bash
npm run bridge -- --adapter-file ../my-app/town-test/adapter.ts --profile profiles/lagos-nigeria.ts --days 7
```

The report then shows how the app works for people like that: who can't read its language, who isn't online, who can't afford it.

## Worked examples

Three real places are included as complete examples, with every figure sourced: `iraq` (central Iraq), `erbil` (Kurdistan Region of Iraq) and `turkey` (central Turkey). Their code is in `src/sim/profiles/examples/` and their sources in [profiles.md](profiles.md) and [calibration.md](calibration.md). Copy from them freely. To use a profile in the browser town (`?profile=...`), add it to `src/sim/profiles/index.ts`; the command-line tools can load any file.

If you build a good profile for your country, please share it back so others can use it.

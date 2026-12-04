# Status (updated 4 December 2026)

See [CLAUDE.md](../CLAUDE.md) for the vision and how this repo relates to the e-health app.

## Done (on `main`)

- **Phase 1 town**: ~100 residents with households, jobs, routines, illness and contagion, clinics and hospital, UI, JSON export, seeded runs.
- **Generic app-testing layer** (`src/integration/`) and the **e-health adapter**: residents log into paired seeded accounts in the real app, run the symptom checker, book and cancel appointments, are checked in at the front desk or ER, log vitals and request refills; sim doctors complete visits, add diagnoses and prescriptions, and approve or reject refills.
- **Town profiles**: `generic` and `iraq` (Friday-Saturday weekend, PHC government hours, private evening clinics, double-shift schools, seasonal flu and diarrhoea), calibrated to the 2024 census, MoH/WHO STEPS 2015, LFS 2021 and WHO workforce data.
- **AI triage option**: `--triage ai` uses the app's real AI symptom checker instead of the rule-based stand-in, and the triage test scores the AI's verdict against what the patient needed at the time of the check.

## Test results so far (e-health app, 14-day runs)

| Check | Result |
| --- | --- |
| Symptom checker advice matches what the illness really needed | **Gemini (app's AI checker): 76%** vs rule-based stand-in: 60% |
| Medication refills handled by sim doctors | **10 / 10** processed correctly |

Run reports are written to `results/` locally (not committed); rerun the bridge to regenerate them.

## Next steps

- Run longer and larger (30+ days, several seeds) and compare Claude vs Gemini triage on the same seed.
- Add scenarios that exercise the newer app features: hospital registration desk, pharmacy dispensing, family accounts, privacy settings and break-glass access, FHIR imports from a hospital system.
- Use the reports as evidence in the MoH presentation/pitch report.
- Further profiles (other Iraqi governorates, rural town).

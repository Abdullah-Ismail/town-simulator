# Resident ideas: what people wish your app did

Most testers only say what broke. The town also says what its residents **wish the app did**, ranked by how many of them asked for each thing. Every run writes these ideas next to the report, in `<run>.ideas.md`, and shows them in the report under **Resident ideas**.

## Free mode (the default, no API key)

Every resident keeps a diary while they use your app: what they tried, where they got stuck, where they waited too long, what they could not find and when they gave up. After the run, the diaries are grouped into ideas:

| What residents ran into | The idea |
| --- | --- |
| Waited longer than their patience allows | Make "Pay" faster, or show that it is working |
| A button that is hidden on a phone screen | Show "Enrol" on phone screens |
| Could not find a button, link or field | Make "Search" easy to find |
| A broken link | Fix the broken page /timetable |
| A server error | Make "Pay" work every time |
| A form refused what they typed | Explain clearly what "Sign up" needs |
| Something that did not do what they expected | Make "Find bread despite a typo" do what people expect |
| Gave up on the app after several failures | Help people recover after something fails |
| The app is not in a language they read | Offer the app in Arabic |

Each idea has the number of residents behind it (each resident counts once), who they were ("4 impatient, 8 on a phone, aged 17-53"), a wish in a resident's own words, the evidence, and the number of the bug report with the exact steps.

**Turning ideas into plans.** The ideas file starts with a short brief for the AI assistant you already build with (Claude Code, Cursor, Copilot, ChatGPT and others). Give it the file, or use the MCP tool `resident_ideas`, and it reads your code and writes a plan for each idea: the files to change, the steps, how to test it and how big it is. No extra key or cost: it is the assistant you already use.

```bash
npx town-tester run --days 3
npx town-tester ideas            # print the newest run's ideas
```

## Smart mode (optional, needs a Claude API key)

```bash
export ANTHROPIC_API_KEY=...     # or: ant auth login
npx town-tester run --days 3 --ideas ai
```

A few residents (6 by default, `--ideas-residents N`) also think the app through with Claude, as themselves: their age, job, user style, device, the groups they belong to and their own diary of using the app. Each one can back ideas other residents already raised (that adds their vote) and give up to two new ideas in their own voice. New ideas that ask for the same thing in different words are grouped, so the ranking still counts people. These show as **thought through** in the report.

- Model: `claude-opus-5-5` at low effort by default; pick another with `--ideas-model`.
- Cost: about seven short requests per run.
- Without a key (or if Claude cannot be reached) the run carries on with the free ideas and the report says why.
- The simulation itself never uses AI: the town, the residents' choices and the score are the same with or without `--ideas ai`.

`--ideas off` leaves the ideas out.

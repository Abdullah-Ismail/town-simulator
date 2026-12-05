# Day, night and weather

The browser town (both the 2.5D and the flat view) now shows the time of day and the weather:

- **Sunrise and sunset**: an orange glow around 05:00-07:00 and 18:00-20:30. Clouds and dust hide most of it.
- **Night**: a dark blue wash, with lit windows wherever someone is still awake (offices and the hospital keep a few lights on).
- **Clouds, rain and dust storms**: a grey or sandy haze, with falling rain or blowing dust over the whole view.
- **Under the clock**: the current weather and a rough temperature, for example "Dust storm · 28°C".

![Dust storm over the Iraqi town](screenshot-weather.png)

## Where the weather comes from

Each town profile can have a `climate`: monthly chances of cloud, rain and dust, and average temperatures. The weather is drawn in 6-hour spells from those chances and the town's seed, and often lasts more than one spell. Spells fade in and out over 45 minutes.

- The **generic** town uses a mild, rainy, dust-free climate.
- The **Iraqi** town (Babil) has winter rain, dry summers, dust storms mostly from March to July and very hot summers. The figures are assumptions, listed in [calibration.md](calibration.md#weather-assumption-looks-only).

Because it only depends on the seed, profile and time, the same run always has the same weather, and a replay shows exactly the weather of the run it came from.

## What it does not do (yet)

Weather is for looks only. Residents do not stay in when it rains, and dust storms do not cause breathing problems. That keeps every test result the same as before. Letting weather change behaviour (fewer shop visits in a storm, more asthma visits after dust) would be a good later step, behind a profile switch so old results stay repeatable.

## Adding a climate to a new profile

```ts
climate: {
  cloudy: [/* Jan..Dec, chance per 6-hour spell */],
  rain: [/* ... */],
  dust: [/* all zeros if there are no dust storms */],
  temperature: [/* average °C per month */],
},
```

Document the source or mark it as an assumption in the profile's calibration notes.

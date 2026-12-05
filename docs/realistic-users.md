# Residents who act like real users

Test scripts are patient, never mistype and never give up. Real people do all three. In journey tests (`defineAppTest`), every resident who uses the app gets a **user style**, so the report shows how the app holds up with the people who will really use it.

## Four kinds of user

| Kind | Who | Waits for an answer | Tries again after a server error | Taps "submit" twice | Slips | Gives up after |
| --- | --- | --- | --- | --- | --- | --- |
| Everyday user | most people | 10 s | once | 3% | 5% | 4 failed tries |
| Impatient | more common under 35 | 3 s | never | 12% | 8% | 2 failed tries |
| Not good with technology | low tech-savviness, many over 65 | 20 s | twice | 15% | 25% | 3 failed tries |
| Patient and careful | more common over 45 | 30 s | twice | never | 2% | 6 failed tries |

Styles come from each resident's age and tech-savviness and the seed, so the same seed gives the same people.

- **Waiting**: if an answer takes longer than their patience, they give up on that step ("gave up waiting"), even if the app finished the job. This uses real response times, so a very slow app can vary a little between runs.
- **Trying again**: only after a server error (5xx), a timeout, "too many requests" or no answer. Not after a normal refusal such as "out of stock".
- **Double taps**: only on steps the test marks `{ doubleTap: true }` (pay, send, book). Both taps are sent at once; the report counts how often the app accepted both, which can mean duplicate orders.
- **Slips**: the test decides where they can happen with `a.mistake()`, e.g. a typo in a search.
- **Giving up**: after enough failed journeys, a resident stops using the app for the rest of the run, and rates it 1 star.

## Languages

Each town profile says which languages residents read. In the generic town everyone reads English. In the Iraq town most read only Arabic, younger and tech-savvy residents often read English too, and a few read Kurdish (an assumption; see [calibration.md](calibration.md)). If the test lists the app's languages (`languages: ['en']`), residents who read none of them do not use the app and are counted: "25 residents could not use the app because it is not offered in a language they read".

## In the report

A **How users felt** section:

- the average star rating and how many users gave up;
- a table per kind of user: tries, how many worked, rating, gave up (for example, "Not good with technology" users at 33% while everyone else is at 90%);
- what unhappy users would say, from each one's first bad moment;
- how often users retried, double-tapped and gave up waiting;
- who was left out by language.

The main findings repeat the headline: rating, the kind of user that did worst, double taps the app accepted, and residents left out by language.

## Turning it off

`--behaviour simple` (or `behaviour: 'simple'` in the test) makes residents act like a test script again: no waiting limit, retries, double taps, slips or giving up. Languages are still counted.

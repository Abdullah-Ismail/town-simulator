import { hm } from '../clock';
import { DISEASES, HOSPITAL, SICK_LEAVE } from '../health';
import type { PlanBlock, Resident } from '../types';
import type { Brain, BrainContext, Decision, KeyMoment } from './brain';
import { PlanBuilder } from './plan';

/** Deterministic, rule-based behaviour: daily routines plus simple care-seeking rules. */
export class RuleBrain implements Brain {
  readonly id = 'rules';

  planDay(r: Resident, ctx: BrainContext): PlanBlock[] {
    const { map, rng, weekday, profile } = ctx;
    const home = r.homeId;
    const p = new PlanBuilder('home', home);
    const weekend = ctx.restDay;
    const pickId = (kind: Parameters<typeof map.byKind>[0]) => rng.pick(map.byKind(kind)).id;
    const park = () => pickId('park');

    // 1. Sleep.
    p.fill(r.bedtime, r.wake, 'sleeping', home);

    // 2. Work / school.
    const sh = r.shift;
    const workAct = r.occupation === 'student' ? 'school' : 'working';
    if (sh && r.workId !== null) {
      if (sh.end < sh.start) {
        if (sh.days[(weekday + 6) % 7]) p.fill(0, sh.end, workAct, r.workId);
        if (sh.days[weekday]) p.fill(sh.start, 1440, workAct, r.workId);
      } else if (sh.days[weekday]) {
        p.fill(sh.start, sh.end, workAct, r.workId);
        // Lunch break at work (or a café for some office workers).
        if (sh.start <= hm(11, 30) && sh.end >= hm(14)) {
          const cafe = r.occupation === 'office' && rng.chance(0.3);
          const len = r.occupation === 'student' ? 30 : 40;
          p.fill(hm(12), hm(12) + len, 'eating', cafe ? pickId('cafe') : r.workId);
        }
      }
    }

    // 2b. Second job (e.g. a doctor's private evening clinic).
    const job2 = r.secondJob;
    if (job2 && job2.shift.days[weekday]) p.fill(job2.shift.start, job2.shift.end, 'working', job2.workId);

    // 3. Meals at home when there is time.
    p.placeIfFree([r.wake + 10, r.wake + 30], 20, 'eating', home);
    p.placeIfFree(profile.routine.lunch, 40, 'eating', home);
    p.placeIfFree(profile.routine.dinner, 45, 'eating', home);

    // 4. Leisure, sports and errands.
    const a = r.traits.activeness;
    switch (r.ageGroup) {
      case 'toddler':
        if (rng.chance(0.4)) p.placeIfFree([hm(10), hm(16)], 60, 'playing', park());
        break;
      case 'child':
      case 'teen':
        if (rng.chance(0.25 + a * 0.6)) {
          p.placeIfFree(weekend ? [hm(10), hm(15)] : [hm(15, 30), hm(16, 30)], 90, 'playing', park());
        }
        if (r.ageGroup === 'teen' && rng.chance(a * 0.3)) p.placeIfFree([hm(17, 30), hm(19, 30)], 60, 'exercising', pickId('gym'));
        break;
      case 'adult':
        if (rng.chance(a * 0.7)) {
          const gym = rng.chance(0.6);
          const starts = weekend ? [hm(10), hm(16)] : [hm(6, 30), hm(17, 30), hm(19, 30), hm(20, 30), hm(10)];
          p.placeIfFree(starts, 60, gym ? 'exercising' : 'walking', gym ? pickId('gym') : park());
        }
        if (rng.chance(0.2)) p.placeIfFree([hm(17, 30), hm(10, 30), hm(19, 30), hm(16, 30)], 45, 'shopping', pickId('supermarket'));
        if (weekend && rng.chance(r.traits.sociability * 0.5)) p.placeIfFree([hm(14), hm(11)], 90, 'socializing', pickId('cafe'));
        break;
      case 'elderly':
        if (rng.chance(0.4 + a * 0.4)) p.placeIfFree([hm(9, 30), hm(10, 30), hm(16)], 60, 'walking', park());
        if (rng.chance(0.25)) p.placeIfFree([hm(11), hm(15), hm(10)], 45, 'shopping', pickId('supermarket'));
        if (rng.chance(r.traits.sociability * 0.5)) p.placeIfFree([hm(15), hm(14)], 60, 'socializing', pickId('cafe'));
        break;
    }
    return p.toBlocks();
  }

  decide(r: Resident, moment: KeyMoment, ctx: BrainContext): Decision {
    const ill = moment.illness;
    const label = DISEASES[ill.disease].label.toLowerCase();
    // App users check their app even when they feel very ill; it can't talk them out of hospital.
    const advice = ctx.consultApps(r, moment);
    if (ill.severity >= HOSPITAL) return { action: 'hospital', reason: `severe ${label}` };
    if (advice.some((a) => a.recommend === 'hospital')) return { action: 'hospital', reason: `app advised hospital (${label})` };

    let score = ill.severity + r.traits.healthConsciousness * 0.4 + r.chronic.length * 0.1;
    if (r.ageGroup === 'elderly' || r.ageGroup === 'toddler' || r.ageGroup === 'child') score += 0.2;
    if (ill.disease === 'sprain' || ill.disease === 'chronicFlare') score += 0.4;
    if (moment.kind === 'worsened') score += 0.2;
    const appSaysClinic = advice.some((a) => a.recommend === 'clinic');
    if (appSaysClinic) score += 0.25;

    if (score >= 0.85) return { action: 'clinic', reason: appSaysClinic ? `app advised a doctor (${label})` : `wants a doctor for ${label}` };
    if (ill.severity >= SICK_LEAVE) return { action: 'rest', reason: `staying home with ${label}` };
    return { action: 'ignore', reason: `mild ${label}, carrying on` };
  }
}

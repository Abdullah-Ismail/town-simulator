import { DISEASES } from '../../health';
import type { AppPlugin } from '../plugin';

/**
 * Example e-health app: a symptom checker that tells users whether to see a
 * doctor. It shows how a real app under test could be plugged into the town.
 */
export const symptomChecker: AppPlugin = {
  id: 'symptom-checker',
  name: 'Symptom Checker',
  description: 'Example e-health app that triages symptoms and nudges users to a clinic when needed.',
  adoption: (r, rng) => r.age >= 13 && rng.chance(r.traits.techSavvy * 0.7),
  onKeyMoment(r, moment, api) {
    const ill = moment.illness;
    const risky = r.age >= 67 || r.chronic.length > 0;
    let recommend: 'hospital' | 'clinic' | 'rest';
    if (ill.severity >= 0.65) recommend = 'hospital';
    else if (ill.severity >= 0.3 || (risky && ill.severity >= 0.2) || ill.disease === 'sprain') recommend = 'clinic';
    else recommend = 'rest';
    const message = `${DISEASES[ill.disease].label}: recommends ${recommend}`;
    api.emit({ type: 'app.used', residentId: r.id, appId: 'symptom-checker', detail: message });
    return { appId: 'symptom-checker', recommend, message };
  },
};

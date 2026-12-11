import { additionalOfficialIntakes } from './additionalOfficialIntake.mjs';
import { officialPublicationCheck, verifiedRound } from './shoryokukaOfficial.mjs';

export const baselineOfficialIntake = Object.freeze({
  row: verifiedRound,
  verify: officialPublicationCheck,
});

export const officialIntakeCatalog = Object.freeze([
  baselineOfficialIntake,
  ...additionalOfficialIntakes,
]);

export function officialIntakeTargets(additionsOnly = false) {
  return additionsOnly ? additionalOfficialIntakes : officialIntakeCatalog;
}

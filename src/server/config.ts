export function simulatorStageGapSeconds(value = process.env.SIMULATOR_STAGE_GAP_SECONDS) {
  const seconds = value?.trim() ? Number(value) : 60;
  if (!Number.isSafeInteger(seconds) || seconds <= 0) {
    throw new Error("SIMULATOR_STAGE_GAP_SECONDS must be a positive integer.");
  }

  return seconds;
}

/** MoveKit's website. */
export const MOVEKIT_URL = "https://movekit.com";

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * The public page of one exercise animation, for example exerciseUrl("barbell-squat").
 * @param {string} slug lowercase words joined by hyphens
 * @returns {string}
 */
export function exerciseUrl(slug) {
  if (typeof slug !== "string" || !slugPattern.test(slug)) {
    throw new TypeError(`movekit: "${slug}" is not an exercise slug (lowercase words joined by hyphens)`);
  }
  return `${MOVEKIT_URL}/exercises/${slug}`;
}

/** Where to find things on movekit.com. */
export const links = Object.freeze({
  library: `${MOVEKIT_URL}/library`,
  pricing: `${MOVEKIT_URL}/pricing`,
  freeSample: `${MOVEKIT_URL}/free-sample`,
  licensing: `${MOVEKIT_URL}/licensing`,
});

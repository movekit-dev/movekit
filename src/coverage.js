/**
 * Exercise name normalization and catalogue coverage matching.
 * Universal ES module with zero Node-only dependencies.
 */

const ABBREVIATIONS = new Map([
  ["db", "dumbbell"],
  ["bb", "barbell"],
  ["kb", "kettlebell"],
  ["bw", "bodyweight"],
  ["ez", "ez bar"],
  ["ohp", "overhead press"],
  ["rdl", "romanian deadlift"],
  ["sldl", "stiff leg deadlift"],
  ["lat", "lat"],
  ["abs", "ab"],
  ["quads", "quadriceps"],
  ["hams", "hamstrings"],
  ["traps", "trapezius"],
  ["delts", "shoulders"],
]);

/**
 * Normalize an exercise name for comparison: lowercase, expand common fitness
 * abbreviations, collapse punctuation, and trim.
 * @param {string} value
 * @returns {string}
 */
export function normalizeExerciseName(value) {
  const cleaned = String(value ?? "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned
    .split(/\s+/)
    .map((token) => ABBREVIATIONS.get(token) ?? token)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Strip trailing plural s/es on words longer than 3 chars for loose equality.
 * @param {string} normalized
 * @returns {string}
 */
function singularizeTokens(normalized) {
  return normalized
    .split(" ")
    .filter(Boolean)
    .map((word) => {
      if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
      if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
      return word;
    })
    .join(" ");
}

/**
 * Compact string with spaces removed (matches "pushups" to "push ups").
 * @param {string} normalized
 * @returns {string}
 */
function compact(normalized) {
  return singularizeTokens(normalized).replace(/\s+/g, "");
}

/**
 * Bounded Levenshtein edit distance (returns maxDistance + 1 if exceeded).
 * @param {string} a
 * @param {string} b
 * @param {number} maxDistance
 * @returns {number}
 */
function levenshtein(a, b, maxDistance = 2) {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDistance) return maxDistance + 1;
  let prev = new Array(lb + 1);
  let curr = new Array(lb + 1);
  for (let j = 0; j <= lb; j += 1) prev[j] = j;
  for (let i = 1; i <= la; i += 1) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= lb; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDistance) return maxDistance + 1;
    [prev, curr] = [curr, prev];
  }
  return prev[lb];
}

/**
 * Match a list of exercise names against MoveKit catalog entries.
 * @param {string[]} names
 * @param {Array<{ id: string, slug: string, name: string, aliases?: string[], primaryMuscles?: string[], equipment?: string[], url?: string }>} catalogExercises
 * @param {Set<string> | null} ownedIds
 */
export function matchExerciseCoverage(names, catalogExercises, ownedIds = null) {
  if (!Array.isArray(names)) {
    throw new TypeError("movekit: checkCoverage expects an array of exercise names");
  }

  const bySlug = new Map();
  const byExactName = new Map();
  const byAlias = new Map();
  const byNormalized = new Map();
  const byCompact = new Map();
  const indexed = [];

  for (const exercise of catalogExercises) {
    const slugLower = exercise.slug.toLowerCase();
    const nameLower = exercise.name.toLowerCase();
    bySlug.set(slugLower, exercise);
    byExactName.set(nameLower, exercise);

    const normName = normalizeExerciseName(exercise.name);
    if (normName && !byNormalized.has(normName)) byNormalized.set(normName, exercise);
    const compName = compact(normName);
    if (compName && !byCompact.has(compName)) byCompact.set(compName, exercise);

    const aliasNorms = [];
    for (const alias of exercise.aliases ?? []) {
      const aliasLower = alias.toLowerCase();
      if (!byAlias.has(aliasLower)) byAlias.set(aliasLower, exercise);
      const normAlias = normalizeExerciseName(alias);
      if (normAlias) {
        aliasNorms.push(normAlias);
        if (!byNormalized.has(normAlias)) byNormalized.set(normAlias, exercise);
        const compAlias = compact(normAlias);
        if (compAlias && !byCompact.has(compAlias)) byCompact.set(compAlias, exercise);
      }
    }

    indexed.push({
      exercise,
      normName,
      tokens: new Set([
        ...normName.split(" ").filter(Boolean),
        ...singularizeTokens(normName).split(" ").filter(Boolean),
      ]),
      rawTokenCount: normName.split(" ").filter(Boolean).length,
      aliasTokens: aliasNorms.map((n) => ({
        set: new Set([
          ...n.split(" ").filter(Boolean),
          ...singularizeTokens(n).split(" ").filter(Boolean),
        ]),
        rawCount: n.split(" ").filter(Boolean).length,
      })),
    });
  }

  const matched = [];
  const unmatched = [];

  for (const rawInput of names) {
    const input = String(rawInput ?? "").trim();
    if (!input) continue;
    const lower = input.toLowerCase();
    const norm = normalizeExerciseName(input);
    const comp = compact(norm);

    let hit = null;
    let matchType = null;
    let confidence = "high";

    if (bySlug.has(lower)) {
      hit = bySlug.get(lower);
      matchType = "exact_slug";
    } else if (byExactName.has(lower)) {
      hit = byExactName.get(lower);
      matchType = "exact_name";
    } else if (byAlias.has(lower)) {
      hit = byAlias.get(lower);
      matchType = "alias";
    } else if (norm && byNormalized.has(norm)) {
      hit = byNormalized.get(norm);
      matchType = "normalized";
    } else if (comp && byCompact.has(comp)) {
      hit = byCompact.get(comp);
      matchType = "normalized";
    } else if (norm) {
      // Fuzzy token matching: every query word must match (exact or Levenshtein <= 1)
      // a candidate word, preferring the closest candidate length.
      const qRawTokens = norm.split(" ").filter(Boolean);
      const qSingTokens = singularizeTokens(norm).split(" ").filter(Boolean);
      let best = null;
      let bestScore = -1;

      for (const entry of indexed) {
        const candidates = [
          { set: entry.tokens, rawCount: entry.rawTokenCount },
          ...entry.aliasTokens,
        ];
        for (const cand of candidates) {
          if (cand.rawCount === 0) continue;
          const tList = [...cand.set];
          let matchedWords = 0;
          let exactWords = 0;
          for (let idx = 0; idx < qRawTokens.length; idx += 1) {
            const qr = qRawTokens[idx];
            const qs = qSingTokens[idx] ?? qr;
            if (cand.set.has(qr) || cand.set.has(qs)) {
              matchedWords += 1;
              exactWords += 1;
            } else if (qr.length >= 4 && tList.some((ct) => levenshtein(qr, ct, 1) <= 1 || levenshtein(qs, ct, 1) <= 1)) {
              matchedWords += 1;
            }
          }
          if (matchedWords === qRawTokens.length) {
            const precision = matchedWords / Math.max(cand.rawCount, qRawTokens.length);
            const exactRatio = exactWords / qRawTokens.length;
            const score = precision * 0.75 + exactRatio * 0.25;
            if (score > bestScore && score >= 0.45) {
              bestScore = score;
              best = entry.exercise;
            }
          }
        }
      }

      if (best) {
        hit = best;
        matchType = "fuzzy";
        confidence = bestScore >= 0.75 ? "high" : "medium";
      }
    }

    if (hit) {
      const owned = ownedIds ? ownedIds.has(hit.id) : null;
      matched.push({
        input,
        id: hit.id,
        slug: hit.slug,
        name: hit.name,
        matchType,
        confidence,
        ...(owned !== null ? { owned, access: owned ? "licensed" : "locked" } : {}),
        url: hit.url ?? `https://movekit.com/exercises/${hit.slug}`,
      });
    } else {
      unmatched.push(input);
    }
  }

  const total = matched.length + unmatched.length;
  const ownedCount = ownedIds ? matched.filter((m) => m.owned).length : null;

  return {
    total,
    matchedCount: matched.length,
    unmatchedCount: unmatched.length,
    ...(ownedCount !== null ? { ownedCount } : {}),
    coverageRate: total > 0 ? Number((matched.length / total).toFixed(4)) : 0,
    catalogCount: catalogExercises.length,
    matched,
    unmatched,
  };
}

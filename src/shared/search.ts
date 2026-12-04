export interface PreparedSearchQuery {
  normalized: string;
  tokens: string[];
}

function isAlphaNumericCode(code: number): boolean {
  return (code >= 97 && code <= 122) || (code >= 48 && code <= 57);
}

/**
 * Normalizes and tokenizes a search query once so it can be reused across many targets.
 */
export function prepareSearchQuery(query: string): PreparedSearchQuery | null {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return null;
  return {
    normalized,
    tokens: normalized.split(/\s+/),
  };
}

function findFuzzyTokenIndices(token: string, lowerText: string): number[] | null {
  if (!token) return [];
  if (!lowerText) return null;

  const exactIdx = lowerText.indexOf(token);
  if (exactIdx !== -1) {
    const out = new Array<number>(token.length);
    for (let i = 0; i < token.length; i++) out[i] = exactIdx + i;
    return out;
  }

  const indices: number[] = [];
  let ti = 0;
  for (let i = 0; i < lowerText.length && ti < token.length; i++) {
    if (lowerText[i] === token[ti]) {
      indices.push(i);
      ti++;
    }
  }
  return ti === token.length ? indices : null;
}

function scoreFuzzyToken(token: string, lowerText: string): number {
  if (!token) return 1;
  if (!lowerText) return -1;

  const exactIdx = lowerText.indexOf(token);
  if (exactIdx !== -1) {
    const isBoundary = exactIdx === 0 || !isAlphaNumericCode(lowerText.charCodeAt(exactIdx - 1));
    return token.length * 12 + (isBoundary ? 20 : 0) + Math.max(0, 15 - exactIdx);
  }

  const indices: number[] = [];
  let ti = 0;
  for (let i = 0; i < lowerText.length && ti < token.length; i++) {
    if (lowerText[i] === token[ti]) {
      indices.push(i);
      ti++;
    }
  }
  if (ti !== token.length) return -1;

  let score = token.length * 2;
  for (let k = 0; k < indices.length; k++) {
    const idx = indices[k];
    if (idx === 0 || !isAlphaNumericCode(lowerText.charCodeAt(idx - 1))) {
      score += 5;
    }
    if (k > 0 && indices[k - 1] + 1 === idx) {
      score += 6;
    }
  }
  const span = indices[indices.length - 1] - indices[0] + 1;
  score += Math.max(0, 12 - (span - token.length));
  return score;
}

export function scorePreparedFuzzy(prepared: PreparedSearchQuery | null, lowerTarget: string | undefined): number {
  if (!prepared) return 0;
  if (!lowerTarget) return -1;
  if (lowerTarget === prepared.normalized) return 1000;

  let total = 0;
  const tokens = prepared.tokens;
  for (let i = 0; i < tokens.length; i++) {
    const tokenScore = scoreFuzzyToken(tokens[i], lowerTarget);
    if (tokenScore < 0) return -1;
    total += tokenScore;
  }
  return total;
}

export function scorePreparedBestFuzzy(
  prepared: PreparedSearchQuery | null,
  lowerTargets: ReadonlyArray<string>,
): number {
  if (!prepared) return 0;
  if (lowerTargets.length === 0) return -1;

  let total = 0;
  const tokens = prepared.tokens;
  for (let t = 0; t < tokens.length; t++) {
    const token = tokens[t];
    let bestForToken = -1;
    for (let i = 0; i < lowerTargets.length; i++) {
      const target = lowerTargets[i];
      if (!target) continue;
      const s = scoreFuzzyToken(token, target);
      if (s > bestForToken) {
        bestForToken = s;
      }
    }
    if (bestForToken < 0) return -1;
    total += bestForToken;
  }
  return total;
}

export function getPreparedFuzzyMatchIndices(
  prepared: PreparedSearchQuery | null,
  lowerTarget: string | undefined,
): number[] {
  if (!prepared || !lowerTarget) return [];

  const tokens = prepared.tokens;
  if (tokens.length === 1) {
    return findFuzzyTokenIndices(tokens[0], lowerTarget) ?? [];
  }

  const matched = new Set<number>();
  for (let t = 0; t < tokens.length; t++) {
    const indices = findFuzzyTokenIndices(tokens[t], lowerTarget);
    if (indices) {
      for (let i = 0; i < indices.length; i++) {
        matched.add(indices[i]);
      }
    }
  }
  return Array.from(matched).sort((a, b) => a - b);
}

/**
 * Returns a relevance score (>= 0, higher is better) if every token in `query`
 * fuzzy-matches `target`, or -1 if it does not match.
 */
export function getFuzzyMatchScore(query: string, target: string | undefined): number {
  const prepared = prepareSearchQuery(query);
  if (!prepared) return 0;
  if (!target) return -1;
  return scorePreparedFuzzy(prepared, target.toLowerCase());
}

/**
 * Returns the combined best relevance score (>= 0, higher is better) across `targets`,
 * or -1 if any token in `query` fails to match any target.
 */
export function getBestFuzzyScore(query: string, targets: Array<string | undefined>): number {
  const prepared = prepareSearchQuery(query);
  if (!prepared) return 0;

  const lowerTargets: string[] = [];
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i];
    if (t) lowerTargets.push(t.toLowerCase());
  }
  return scorePreparedBestFuzzy(prepared, lowerTargets);
}

/**
 * Returns sorted unique character indices in `target` matched by tokens in `query`.
 */
export function getFuzzyMatchIndices(query: string, target: string | undefined): number[] {
  const prepared = prepareSearchQuery(query);
  if (!prepared || !target) return [];
  return getPreparedFuzzyMatchIndices(prepared, target.toLowerCase());
}

/**
 * Returns true if every whitespace-separated token in `query` fuzzy-matches `target`.
 */
export function fuzzyMatch(query: string, target: string | undefined): boolean {
  return getFuzzyMatchScore(query, target) >= 0;
}

/**
 * Returns true if every whitespace-separated token in `query` fuzzy-matches
 * at least one non-empty string in `targets`.
 */
export function fuzzyMatchAny(query: string, targets: Array<string | undefined>): boolean {
  return getBestFuzzyScore(query, targets) >= 0;
}

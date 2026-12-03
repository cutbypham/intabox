function findFuzzyTokenIndices(token: string, text: string): number[] | null {
  if (!token) return [];
  if (!text) return null;

  const exactIdx = text.indexOf(token);
  if (exactIdx !== -1) {
    const out: number[] = [];
    for (let i = 0; i < token.length; i++) out.push(exactIdx + i);
    return out;
  }

  const indices: number[] = [];
  let ti = 0;
  for (let i = 0; i < text.length && ti < token.length; i++) {
    if (text[i] === token[ti]) {
      indices.push(i);
      ti++;
    }
  }
  return ti === token.length ? indices : null;
}

function scoreFuzzyToken(token: string, text: string): number {
  if (!token) return 1;
  if (!text) return -1;

  const exactIdx = text.indexOf(token);
  if (exactIdx !== -1) {
    const isBoundary = exactIdx === 0 || !/[a-z0-9]/.test(text[exactIdx - 1]);
    return token.length * 12 + (isBoundary ? 20 : 0) + Math.max(0, 15 - exactIdx);
  }

  const indices: number[] = [];
  let ti = 0;
  for (let i = 0; i < text.length && ti < token.length; i++) {
    if (text[i] === token[ti]) {
      indices.push(i);
      ti++;
    }
  }
  if (ti !== token.length) return -1;

  let score = token.length * 2;
  for (let k = 0; k < indices.length; k++) {
    const idx = indices[k];
    if (idx === 0 || !/[a-z0-9]/.test(text[idx - 1])) {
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

/**
 * Returns a relevance score (>= 0, higher is better) if every token in `query`
 * fuzzy-matches `target`, or -1 if it does not match.
 */
export function getFuzzyMatchScore(query: string, target: string | undefined): number {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return 0;
  if (!target) return -1;

  const normalizedTarget = target.toLowerCase();
  if (normalizedTarget === normalizedQuery) return 1000;

  let total = 0;
  for (const token of normalizedQuery.split(/\s+/)) {
    const tokenScore = scoreFuzzyToken(token, normalizedTarget);
    if (tokenScore < 0) return -1;
    total += tokenScore;
  }
  return total;
}

/**
 * Returns the combined best relevance score (>= 0, higher is better) across `targets`,
 * or -1 if any token in `query` fails to match any target.
 */
export function getBestFuzzyScore(query: string, targets: Array<string | undefined>): number {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return 0;

  const normalizedTargets = targets.filter((t): t is string => Boolean(t)).map(t => t.toLowerCase());
  if (normalizedTargets.length === 0) return -1;

  let total = 0;
  for (const token of normalizedQuery.split(/\s+/)) {
    let bestForToken = -1;
    for (let i = 0; i < normalizedTargets.length; i++) {
      const s = scoreFuzzyToken(token, normalizedTargets[i]);
      if (s > bestForToken) {
        bestForToken = s;
      }
    }
    if (bestForToken < 0) return -1;
    total += bestForToken;
  }
  return total;
}

/**
 * Returns sorted unique character indices in `target` matched by tokens in `query`.
 */
export function getFuzzyMatchIndices(query: string, target: string | undefined): number[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery || !target) return [];

  const normalizedTarget = target.toLowerCase();
  const matched = new Set<number>();
  for (const token of normalizedQuery.split(/\s+/)) {
    const indices = findFuzzyTokenIndices(token, normalizedTarget);
    if (indices) {
      for (const idx of indices) matched.add(idx);
    }
  }
  return Array.from(matched).sort((a, b) => a - b);
}

/**
 * Returns true if every whitespace-separated token in `query` fuzzy-matches `target`.
 */
export function fuzzyMatch(query: string, target: string | undefined): boolean {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return true;
  if (!target) return false;

  const normalizedTarget = target.toLowerCase();
  const tokens = normalizedQuery.split(/\s+/);
  return tokens.every(token => scoreFuzzyToken(token, normalizedTarget) >= 0);
}

/**
 * Returns true if every whitespace-separated token in `query` fuzzy-matches
 * at least one non-empty string in `targets`.
 */
export function fuzzyMatchAny(query: string, targets: Array<string | undefined>): boolean {
  return getBestFuzzyScore(query, targets) >= 0;
}

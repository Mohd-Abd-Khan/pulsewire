import type {
  Article,
  NewsCategory,
  TrendingCategoryFilter,
  TrendingScoreBreakdown,
  TrendingTopic,
  TrendingWindow,
  TrendingWindowCoverage,
} from "../models/news.model";

export const MAX_TRENDING_ARTICLES_PROCESSED = 160;
const HTML_TAG_RE = /<[^>]*>/g;
const TRUNCATION_RE = /\s*\[\+?\d+\s*chars\]\s*$/i;
const TRACKING_PARAM_PREFIXES = ["utm_", "fbclid", "gclid", "mc_", "ref"];

const WINDOW_DURATION_MS: Readonly<Record<TrendingWindow, number>> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
};

const WINDOW_HALF_LIFE_HOURS: Readonly<Record<TrendingWindow, number>> = {
  "24h": 12,
  "7d": 48,
};

const ALLOWED_TWO_CHAR_TOPICS = new Set([
  "ai",
  "ev",
  "f1",
  "uk",
  "us",
  "eu",
  "un",
  "5g",
  "6g",
]);

const PROTECTED_PLURALS = new Set([
  "news",
  "sports",
  "business",
  "series",
  "electronics",
  "economics",
  "analytics",
  "robotics",
  "chips",
  "tennis",
  "mars",
  "olympics",
  "windows",
  "linux",
  "us",
]);

const STOPWORDS = new Set([
  "a",
  "about",
  "above",
  "across",
  "after",
  "again",
  "against",
  "all",
  "almost",
  "also",
  "amid",
  "among",
  "an",
  "and",
  "another",
  "any",
  "are",
  "around",
  "article",
  "articles",
  "as",
  "associated",
  "at",
  "back",
  "be",
  "because",
  "been",
  "before",
  "being",
  "below",
  "between",
  "big",
  "bloomberg",
  "both",
  "breaking",
  "but",
  "by",
  "can",
  "click",
  "continue",
  "could",
  "coverage",
  "daily",
  "day",
  "days",
  "detail",
  "details",
  "did",
  "do",
  "does",
  "doing",
  "done",
  "down",
  "during",
  "each",
  "even",
  "every",
  "excerpt",
  "expected",
  "explained",
  "few",
  "first",
  "for",
  "from",
  "further",
  "get",
  "gets",
  "getting",
  "global",
  "going",
  "good",
  "got",
  "great",
  "had",
  "has",
  "have",
  "having",
  "he",
  "her",
  "here",
  "heres",
  "high",
  "higher",
  "highlights",
  "him",
  "his",
  "how",
  "however",
  "if",
  "in",
  "including",
  "into",
  "is",
  "it",
  "its",
  "just",
  "know",
  "last",
  "latest",
  "learn",
  "least",
  "less",
  "like",
  "likely",
  "live",
  "look",
  "looks",
  "made",
  "major",
  "make",
  "makes",
  "making",
  "many",
  "may",
  "might",
  "million",
  "billion",
  "month",
  "months",
  "more",
  "most",
  "much",
  "must",
  "near",
  "need",
  "new",
  "newly",
  "news",
  "newsletter",
  "next",
  "no",
  "not",
  "now",
  "of",
  "off",
  "often",
  "on",
  "once",
  "one",
  "only",
  "opinion",
  "or",
  "other",
  "others",
  "our",
  "out",
  "outlet",
  "outlets",
  "over",
  "overview",
  "own",
  "part",
  "past",
  "people",
  "per",
  "plan",
  "plans",
  "press",
  "quarter",
  "read",
  "reading",
  "recent",
  "report",
  "reported",
  "reportedly",
  "reports",
  "reuters",
  "review",
  "right",
  "said",
  "same",
  "say",
  "saying",
  "says",
  "see",
  "set",
  "several",
  "she",
  "should",
  "show",
  "shows",
  "since",
  "so",
  "some",
  "sources",
  "still",
  "stories",
  "story",
  "subscribe",
  "such",
  "summary",
  "take",
  "takes",
  "taking",
  "than",
  "that",
  "the",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "thing",
  "things",
  "this",
  "those",
  "though",
  "three",
  "through",
  "time",
  "times",
  "to",
  "today",
  "top",
  "two",
  "under",
  "until",
  "up",
  "update",
  "updates",
  "use",
  "used",
  "using",
  "very",
  "video",
  "via",
  "want",
  "wants",
  "was",
  "watch",
  "way",
  "we",
  "week",
  "weeks",
  "well",
  "were",
  "what",
  "when",
  "where",
  "which",
  "while",
  "who",
  "why",
  "will",
  "with",
  "within",
  "without",
  "work",
  "world",
  "would",
  "year",
  "years",
  "yet",
  "you",
  "your",
]);

interface PreparedArticle {
  article: Article;
  cleanTitle: string;
  cleanDescription: string;
  titleTokens: string[];
  titleTokenSet: Set<string>;
  canonicalUrl: string;
  normalizedSource: string | null;
  publishedMs: number | null;
}

interface CandidateTokenStats {
  displayFormVotes: Map<string, number>;
  articles: Map<string, PreparedArticle>;
  titleHitArticleIds: Set<string>;
  isMultiWord: boolean;
  isProperEntity: boolean;
  tokenCount: number;
}

function sanitizeText(raw: string | undefined | null): string {
  if (typeof raw !== "string") {
    return "";
  }
  return raw
    .replace(HTML_TAG_RE, " ")
    .replace(TRUNCATION_RE, "")
    .replace(/[’']/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function stripHeadlinePublisherTail(title: string): string {
  // Common syndication pattern: "Headline text - Reuters" or "Headline text | CNBC"
  return title.replace(/\s+(?:-|\||—|–)\s+[A-Z][A-Za-z0-9.&'\s]{1,35}$/, "").trim();
}

function canonicalizeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return "";
  }
  try {
    const parsed = new URL(trimmed);
    for (const key of Array.from(parsed.searchParams.keys())) {
      const lowerKey = key.toLowerCase();
      if (TRACKING_PARAM_PREFIXES.some((prefix) => lowerKey.startsWith(prefix))) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.hash = "";
    const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.protocol.toLowerCase()}//${parsed.hostname.toLowerCase()}${pathname}${parsed.search}`;
  } catch {
    return trimmed.toLowerCase();
  }
}

function normalizeSourceName(source: string | undefined | null): string | null {
  const cleaned = sanitizeText(source);
  if (!cleaned) {
    return null;
  }
  const lower = cleaned.toLowerCase();
  if (
    lower === "unknown" ||
    lower === "unknown source" ||
    lower === "n/a" ||
    lower === "na"
  ) {
    return null;
  }
  return cleaned;
}

function parseArticleTimestamp(publishedAt: string | undefined | null): number | null {
  if (typeof publishedAt !== "string" || publishedAt.trim().length === 0) {
    return null;
  }
  const parsed = Date.parse(publishedAt.trim());
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return parsed;
}

function canonicalizeToken(token: string): string {
  let clean = token.toLowerCase().replace(/^'+|'+$/g, "");
  if (clean.endsWith("'s")) {
    clean = clean.slice(0, -2);
  }
  if (
    clean.length >= 5 &&
    !PROTECTED_PLURALS.has(clean) &&
    clean.endsWith("s") &&
    !clean.endsWith("ss") &&
    !clean.endsWith("us") &&
    !clean.endsWith("is")
  ) {
    clean = clean.slice(0, -1);
  }
  return clean;
}

function isValidTopicToken(rawToken: string, canonical: string): boolean {
  if (!canonical || STOPWORDS.has(canonical)) {
    return false;
  }
  if (/^\d+$/.test(canonical)) {
    return false;
  }
  if (canonical.length === 2) {
    return ALLOWED_TWO_CHAR_TOPICS.has(canonical);
  }
  if (canonical.length < 3) {
    return false;
  }
  // Reject non-word punctuation artifacts
  if (!/[a-z]/.test(canonical)) {
    return false;
  }
  void rawToken;
  return true;
}

function extractRawTokens(text: string): string[] {
  const matches = text.match(/[A-Za-z0-9]+(?:['.-][A-Za-z0-9]+)*/g);
  return matches ? matches : [];
}

function computeJaccard(a: Set<string>, b: Set<string>): { jaccard: number; containment: number } {
  if (a.size === 0 || b.size === 0) {
    return { jaccard: 0, containment: 0 };
  }
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) {
      intersection += 1;
    }
  }
  const union = a.size + b.size - intersection;
  const minSize = Math.min(a.size, b.size);
  return {
    jaccard: union > 0 ? intersection / union : 0,
    containment: minSize > 0 ? intersection / minSize : 0,
  };
}

function scoreArticleRichness(prepared: PreparedArticle): number {
  let score = 0;
  if (prepared.normalizedSource) score += 2;
  if (prepared.publishedMs !== null) score += 2;
  if (prepared.article.imageUrl) score += 1;
  if (prepared.cleanDescription.length > 0) score += 2;
  score += Math.min(3, Math.floor(prepared.article.content.length / 150));
  return score;
}

function prepareAndFilterArticles(
  articles: readonly Article[],
  window: TrendingWindow,
  category: TrendingCategoryFilter,
  nowMs: number
): { prepared: PreparedArticle[]; windowFilteredCount: number } {
  const windowMs = WINDOW_DURATION_MS[window];
  const minAllowedMs = nowMs - windowMs;
  const maxAllowedFutureMs = nowMs + 10 * 60 * 1000;

  const bounded = articles.slice(0, MAX_TRENDING_ARTICLES_PROCESSED);
  const inWindow: PreparedArticle[] = [];

  for (const article of bounded) {
    if (!article || typeof article.title !== "string") {
      continue;
    }
    if (category !== "all" && article.category !== category) {
      continue;
    }

    const parsedMs = parseArticleTimestamp(article.publishedAt);
    if (parsedMs !== null) {
      if (parsedMs < minAllowedMs || parsedMs > maxAllowedFutureMs) {
        continue;
      }
    }

    const cleanTitle = stripHeadlinePublisherTail(sanitizeText(article.title));
    if (!cleanTitle) {
      continue;
    }

    const rawTitleTokens = extractRawTokens(cleanTitle);
    const meaningfulTokens: string[] = [];
    for (const tok of rawTitleTokens) {
      const canon = canonicalizeToken(tok);
      if (isValidTopicToken(tok, canon)) {
        meaningfulTokens.push(canon);
      }
    }

    inWindow.push({
      article,
      cleanTitle,
      cleanDescription: sanitizeText(article.description),
      titleTokens: meaningfulTokens,
      titleTokenSet: new Set(meaningfulTokens),
      canonicalUrl: canonicalizeUrl(article.url ?? ""),
      normalizedSource: normalizeSourceName(article.source),
      publishedMs: parsedMs,
    });
  }

  // Exact + near-duplicate collapsing so wire copies across GNews & NewsAPI do not double-count.
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const collapsed: PreparedArticle[] = [];

  for (const candidate of inWindow) {
    const id = candidate.article.id;
    const titleKey = candidate.cleanTitle.toLowerCase();
    if (
      (id && seenIds.has(id)) ||
      (candidate.canonicalUrl && seenUrls.has(candidate.canonicalUrl)) ||
      seenTitles.has(titleKey)
    ) {
      continue;
    }

    let duplicateIndex = -1;
    for (let i = 0; i < collapsed.length; i += 1) {
      const existing = collapsed[i];
      if (
        candidate.titleTokenSet.size >= 3 &&
        existing.titleTokenSet.size >= 3
      ) {
        const { jaccard, containment } = computeJaccard(
          candidate.titleTokenSet,
          existing.titleTokenSet
        );
        const withinTwoDays =
          candidate.publishedMs === null ||
          existing.publishedMs === null ||
          Math.abs(candidate.publishedMs - existing.publishedMs) <=
            48 * 60 * 60 * 1000;

        if (withinTwoDays && (jaccard >= 0.7 || containment >= 0.88)) {
          duplicateIndex = i;
          break;
        }
      }
    }

    if (duplicateIndex >= 0) {
      const existing = collapsed[duplicateIndex];
      if (scoreArticleRichness(candidate) > scoreArticleRichness(existing)) {
        collapsed[duplicateIndex] = candidate;
      }
      continue;
    }

    if (id) seenIds.add(id);
    if (candidate.canonicalUrl) seenUrls.add(candidate.canonicalUrl);
    seenTitles.add(titleKey);
    collapsed.push(candidate);
  }

  return {
    prepared: collapsed,
    windowFilteredCount: inWindow.length,
  };
}

function formatDisplayLabel(rawPhrase: string, isProper: boolean): string {
  const words = rawPhrase.split(/\s+/).filter(Boolean);
  if (isProper) {
    return words.join(" ");
  }
  return words
    .map((word) => {
      if (ALLOWED_TWO_CHAR_TOPICS.has(word.toLowerCase()) || /^[A-Z0-9]{2,5}$/.test(word)) {
        return word.toUpperCase();
      }
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(" ");
}

function extractCandidatesFromText(
  text: string
): Array<{ key: string; display: string; isProperEntity: boolean; tokenCount: number }> {
  if (!text) {
    return [];
  }

  const results: Array<{
    key: string;
    display: string;
    isProperEntity: boolean;
    tokenCount: number;
  }> = [];
  const rawTokens = extractRawTokens(text);

  // 1. Capitalized entity phrases (e.g., "Federal Reserve", "Nvidia Blackwell", "Champions League")
  let entityRun: string[] = [];
  const flushEntityRun = () => {
    if (entityRun.length >= 2) {
      const slice = entityRun.slice(0, 3);
      const canonWords = slice.map((w) => canonicalizeToken(w));
      if (
        canonWords.every((c, idx) => isValidTopicToken(slice[idx], c)) &&
        canonWords.some((c) => !STOPWORDS.has(c))
      ) {
        const key = canonWords.join(" ");
        results.push({
          key,
          display: formatDisplayLabel(slice.join(" "), true),
          isProperEntity: true,
          tokenCount: slice.length,
        });
      }
    }
    entityRun = [];
  };

  for (const tok of rawTokens) {
    const clean = tok.replace(/'s$/i, "");
    const canon = canonicalizeToken(clean);
    const looksCapitalized = /^[A-Z][A-Za-z0-9.-]*$/.test(clean);
    if (looksCapitalized && !STOPWORDS.has(canon) && !/^\d+$/.test(clean)) {
      entityRun.push(clean);
    } else {
      flushEntityRun();
    }
  }
  flushEntityRun();

  // 2. Meaningful non-stopword unigrams, 2-grams, and 3-grams within sentence boundaries
  const segments = text.split(/[.!?;:()\[\]]+/);
  for (const segment of segments) {
    const segTokens = extractRawTokens(segment);
    const validEntries: Array<{ raw: string; canon: string; proper: boolean }> = [];

    for (const raw of segTokens) {
      const clean = raw.replace(/'s$/i, "");
      const canon = canonicalizeToken(clean);
      if (!isValidTopicToken(clean, canon)) {
        // Break contiguous n-grams across stopwords/filler so we don't join unrelated clauses
        if (validEntries.length > 0) {
          emitSegmentNgrams(validEntries, results);
          validEntries.length = 0;
        }
        continue;
      }
      const proper =
        /^[A-Z]{2,6}$/.test(clean) ||
        /^[A-Z][a-z]+[A-Z][A-Za-z0-9]*$/.test(clean) ||
        /^[A-Z][a-z]{2,}$/.test(clean);
      validEntries.push({ raw: clean, canon, proper });
    }

    if (validEntries.length > 0) {
      emitSegmentNgrams(validEntries, results);
    }
  }

  return results;
}

function emitSegmentNgrams(
  entries: ReadonlyArray<{ raw: string; canon: string; proper: boolean }>,
  out: Array<{
    key: string;
    display: string;
    isProperEntity: boolean;
    tokenCount: number;
  }>
): void {
  for (let i = 0; i < entries.length; i += 1) {
    const one = entries[i];
    out.push({
      key: one.canon,
      display: formatDisplayLabel(one.raw, one.proper),
      isProperEntity: one.proper,
      tokenCount: 1,
    });

    if (i + 1 < entries.length) {
      const two = entries[i + 1];
      const bothProper = one.proper && two.proper;
      out.push({
        key: `${one.canon} ${two.canon}`,
        display: formatDisplayLabel(`${one.raw} ${two.raw}`, bothProper),
        isProperEntity: bothProper,
        tokenCount: 2,
      });
    }

    if (i + 2 < entries.length) {
      const two = entries[i + 1];
      const three = entries[i + 2];
      const allProper = one.proper && two.proper && three.proper;
      out.push({
        key: `${one.canon} ${two.canon} ${three.canon}`,
        display: formatDisplayLabel(
          `${one.raw} ${two.raw} ${three.raw}`,
          allProper
        ),
        isProperEntity: allProper,
        tokenCount: 3,
      });
    }
  }
}

function pickBestDisplayName(votes: Map<string, number>): string {
  let bestLabel = "";
  let bestCount = -1;
  for (const [label, count] of votes.entries()) {
    const currentIsAllLower = label === label.toLowerCase();
    const bestIsAllLower = bestLabel === bestLabel.toLowerCase();
    if (
      count > bestCount ||
      (count === bestCount && bestIsAllLower && !currentIsAllLower) ||
      (count === bestCount && label.localeCompare(bestLabel) < 0)
    ) {
      bestLabel = label;
      bestCount = count;
    }
  }
  return bestLabel;
}

function computeTopicMetrics(
  key: string,
  stats: CandidateTokenStats,
  window: TrendingWindow,
  categoryFilter: TrendingCategoryFilter,
  nowMs: number
): TrendingTopic | null {
  const covering = Array.from(stats.articles.values());
  const articleCount = covering.length;
  if (articleCount < 2 || stats.titleHitArticleIds.size < 1) {
    return null;
  }

  // Distinct verified sources: exclude null/unknown sources so missing source metadata cannot fake diversity.
  const distinctSourcesSet = new Set<string>();
  const sourceDisplayByLower = new Map<string, string>();
  for (const entry of covering) {
    if (entry.normalizedSource) {
      const lower = entry.normalizedSource.toLowerCase();
      if (!distinctSourcesSet.has(lower)) {
        distinctSourcesSet.add(lower);
        sourceDisplayByLower.set(lower, entry.normalizedSource);
      }
    }
  }

  const distinctSourceCount = distinctSourcesSet.size;
  // Reject topics driven solely by a single named publisher OR completely unverified sources.
  if (distinctSourceCount < 2) {
    return null;
  }

  // Recency score via exponential half-life decay
  const halfLifeHours = WINDOW_HALF_LIFE_HOURS[window];
  const windowMs = WINDOW_DURATION_MS[window];
  const bucketCount = 6;
  const bucketSpanMs = windowMs / bucketCount;
  const windowStartMs = nowMs - windowMs;
  const occupiedBuckets = new Set<number>();

  let maxDecay = 0;
  let decaySum = 0;
  let newestMs = -1;
  let latestTimestampIso =
    covering[0].article.publishedAt ||
    new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, "Z");

  for (const entry of covering) {
    let decay = 0.25; // Conservative fallback when publication date is missing/invalid
    if (entry.publishedMs !== null) {
      const ageMs = Math.max(0, nowMs - entry.publishedMs);
      const ageHours = ageMs / (60 * 60 * 1000);
      decay = Math.pow(0.5, ageHours / halfLifeHours);

      const bucketIdx = Math.min(
        bucketCount - 1,
        Math.max(0, Math.floor((entry.publishedMs - windowStartMs) / bucketSpanMs))
      );
      occupiedBuckets.add(bucketIdx);

      if (entry.publishedMs > newestMs) {
        newestMs = entry.publishedMs;
        latestTimestampIso = entry.article.publishedAt;
      }
    } else {
      occupiedBuckets.add(0);
    }
    if (decay > maxDecay) {
      maxDecay = decay;
    }
    decaySum += decay;
  }

  const meanDecay = decaySum / articleCount;
  const recencyScore = Number((0.6 * maxDecay + 0.4 * meanDecay).toFixed(4));

  const volumeScore = Number((1 - Math.exp(-articleCount / 4)).toFixed(4));
  const sourceDiversity = Number(
    (1 - Math.exp(-distinctSourceCount / 3)).toFixed(4)
  );
  const maxPossibleBuckets = Math.min(bucketCount, Math.max(2, articleCount));
  const temporalSpread = Number(
    (occupiedBuckets.size / maxPossibleBuckets).toFixed(4)
  );

  // Dominant category computation
  const categoryCounts = new Map<string, number>();
  for (const entry of covering) {
    const cat = entry.article.category || "Global";
    categoryCounts.set(cat, (categoryCounts.get(cat) ?? 0) + 1);
  }
  let dominantCat = "Global";
  let dominantCount = 0;
  for (const [cat, count] of categoryCounts.entries()) {
    if (count > dominantCount) {
      dominantCat = cat;
      dominantCount = count;
    }
  }
  const categoryCoherence = dominantCount / articleCount;
  const resolvedCategory: NewsCategory | "Mixed" =
    categoryFilter !== "all"
      ? categoryFilter
      : categoryCoherence >= 0.5
        ? (dominantCat as NewsCategory)
        : "Mixed";

  const categoryRelevance =
    categoryFilter !== "all"
      ? 1.0
      : Number((0.92 + 0.08 * categoryCoherence).toFixed(4));

  // Specificity bonus: complete multi-word keyphrases & proper entities rank above shorter/generic fragments
  const titleRatio = stats.titleHitArticleIds.size / articleCount;
  const tokenTierFactor =
    stats.tokenCount >= 3
      ? 1.0
      : stats.tokenCount === 2
        ? 0.96
        : stats.isProperEntity
          ? 0.9
          : 0.82;
  const specificityMultiplier = tokenTierFactor * (0.88 + 0.12 * titleRatio);

  const rawWeighted =
    0.32 * volumeScore +
    0.28 * sourceDiversity +
    0.25 * recencyScore +
    0.15 * temporalSpread;

  const trendScore = Number(
    (rawWeighted * categoryRelevance * specificityMultiplier * 100).toFixed(2)
  );

  // Pick representative and sample articles deterministically
  const rankedArticles = [...covering].sort((a, b) => {
    const timeA = a.publishedMs ?? 0;
    const timeB = b.publishedMs ?? 0;
    const scoreA =
      (timeA > 0 ? timeA / Math.max(1, nowMs) : 0.1) +
      (a.article.imageUrl ? 0.15 : 0) +
      (a.cleanDescription ? 0.1 : 0);
    const scoreB =
      (timeB > 0 ? timeB / Math.max(1, nowMs) : 0.1) +
      (b.article.imageUrl ? 0.15 : 0) +
      (b.cleanDescription ? 0.1 : 0);
    if (scoreB !== scoreA) {
      return scoreB - scoreA;
    }
    return a.article.id.localeCompare(b.article.id);
  });

  const representativeArticle = rankedArticles[0].article;
  const sampleArticles = rankedArticles.slice(0, 3).map((entry) => entry.article);
  const relatedArticleIds = rankedArticles.map((entry) => entry.article.id);

  const scoreBreakdown: TrendingScoreBreakdown = {
    volume: volumeScore,
    sourceDiversity,
    recency: recencyScore,
    temporalSpread,
    categoryRelevance,
  };

  return {
    topic: pickBestDisplayName(stats.displayFormVotes),
    normalizedKey: key,
    category: resolvedCategory,
    articleCount,
    distinctSourceCount,
    sources: Array.from(sourceDisplayByLower.values()).slice(0, 10),
    trendScore,
    scoreBreakdown,
    latestPublishedAt: latestTimestampIso,
    representativeArticle,
    relatedArticleIds,
    sampleArticles,
  };
}

function buildWindowCoverage(
  prepared: readonly PreparedArticle[],
  requestedWindow: TrendingWindow,
  topicsCount: number
): TrendingWindowCoverage {
  const validTimestamps = prepared
    .map((entry) => entry.publishedMs)
    .filter((ms): ms is number => ms !== null)
    .sort((a, b) => a - b);

  if (validTimestamps.length === 0) {
    return {
      requestedWindow,
      oldestArticleAt: null,
      newestArticleAt: null,
      actualSpanHours: 0,
      isPartialCoverage: true,
      notice:
        prepared.length === 0
          ? "No recent articles were available inside the requested window."
          : "Available articles lacked valid publication timestamps; recency used conservative fallback weighting.",
    };
  }

  const oldestMs = validTimestamps[0];
  const newestMs = validTimestamps[validTimestamps.length - 1];
  const actualSpanHours = Number(
    Math.max(0, (newestMs - oldestMs) / (60 * 60 * 1000)).toFixed(1)
  );

  const isSevenDayLimited =
    requestedWindow === "7d" && actualSpanHours < 48;
  const isInsufficient = prepared.length < 3 || topicsCount === 0;

  let notice: string | null = null;
  if (isSevenDayLimited && isInsufficient) {
    notice =
      "Upstream top-headlines feeds only surface breaking/recent coverage rather than a full 7-day archive, and current coverage has too few multi-source overlapping stories.";
  } else if (isSevenDayLimited) {
    notice =
      "Upstream top-headlines feeds primarily contain breaking/recent articles; results reflect available recent coverage rather than an exhaustive 7-day historical archive.";
  } else if (isInsufficient) {
    notice =
      "Insufficient multi-source article overlap in the current feed window to detect strong trending topics.";
  }

  return {
    requestedWindow,
    oldestArticleAt: new Date(oldestMs).toISOString().replace(/\.\d{3}Z$/, "Z"),
    newestArticleAt: new Date(newestMs).toISOString().replace(/\.\d{3}Z$/, "Z"),
    actualSpanHours,
    isPartialCoverage: isSevenDayLimited || isInsufficient,
    notice,
  };
}

export interface AnalyzeTrendingOptions {
  window: TrendingWindow;
  category: TrendingCategoryFilter;
  limit: number;
  nowMs?: number;
}

export interface AnalyzeTrendingOutput {
  topics: TrendingTopic[];
  articlesAnalyzed: number;
  deduplicatedArticlesCount: number;
  windowCoverage: TrendingWindowCoverage;
}

export function analyzeTrendingTopics(
  rawArticles: readonly Article[],
  options: AnalyzeTrendingOptions
): AnalyzeTrendingOutput {
  const nowMs = options.nowMs ?? Date.now();
  const { prepared, windowFilteredCount } = prepareAndFilterArticles(
    rawArticles,
    options.window,
    options.category,
    nowMs
  );

  if (prepared.length === 0) {
    return {
      topics: [],
      articlesAnalyzed: 0,
      deduplicatedArticlesCount: 0,
      windowCoverage: buildWindowCoverage([], options.window, 0),
    };
  }

  const candidates = new Map<string, CandidateTokenStats>();

  for (const entry of prepared) {
    const titleCands = extractCandidatesFromText(entry.cleanTitle);
    const descCands = extractCandidatesFromText(entry.cleanDescription);
    const articleSeenKeys = new Set<string>();

    const recordCandidate = (
      cand: {
        key: string;
        display: string;
        isProperEntity: boolean;
        tokenCount: number;
      },
      fromTitle: boolean
    ) => {
      let stats = candidates.get(cand.key);
      if (!stats) {
        stats = {
          displayFormVotes: new Map<string, number>(),
          articles: new Map<string, PreparedArticle>(),
          titleHitArticleIds: new Set<string>(),
          isMultiWord: cand.tokenCount >= 2,
          isProperEntity: cand.isProperEntity,
          tokenCount: cand.tokenCount,
        };
        candidates.set(cand.key, stats);
      }

      if (cand.isProperEntity) {
        stats.isProperEntity = true;
      }

      if (!articleSeenKeys.has(cand.key)) {
        articleSeenKeys.add(cand.key);
        stats.articles.set(entry.article.id, entry);
        stats.displayFormVotes.set(
          cand.display,
          (stats.displayFormVotes.get(cand.display) ?? 0) + (fromTitle ? 2 : 1)
        );
      }

      if (fromTitle) {
        stats.titleHitArticleIds.add(entry.article.id);
      }
    };

    for (const cand of titleCands) {
      recordCandidate(cand, true);
    }
    for (const cand of descCands) {
      recordCandidate(cand, false);
    }
  }

  const scored: TrendingTopic[] = [];
  for (const [key, stats] of candidates.entries()) {
    const topic = computeTopicMetrics(
      key,
      stats,
      options.window,
      options.category,
      nowMs
    );
    if (topic) {
      scored.push(topic);
    }
  }

  // Deterministic ranking before overlap pruning
  scored.sort((a, b) => {
    if (b.trendScore !== a.trendScore) {
      return b.trendScore - a.trendScore;
    }
    if (b.distinctSourceCount !== a.distinctSourceCount) {
      return b.distinctSourceCount - a.distinctSourceCount;
    }
    if (b.articleCount !== a.articleCount) {
      return b.articleCount - a.articleCount;
    }
    const timeDiff =
      (Date.parse(b.latestPublishedAt) || 0) -
      (Date.parse(a.latestPublishedAt) || 0);
    if (timeDiff !== 0) {
      return timeDiff;
    }
    return a.topic.localeCompare(b.topic);
  });

  // Cluster / subsume redundant overlapping keyphrases covering the exact same article set
  const selected: TrendingTopic[] = [];
  for (const candidate of scored) {
    const candIds = new Set(candidate.relatedArticleIds);
    let subsumed = false;

    for (const existing of selected) {
      const existingIds = new Set(existing.relatedArticleIds);
      const { jaccard, containment } = computeJaccard(candIds, existingIds);

      const keySharesToken =
        existing.normalizedKey.includes(candidate.normalizedKey) ||
        candidate.normalizedKey.includes(existing.normalizedKey);

      if (
        jaccard >= 0.75 ||
        (keySharesToken && containment >= 0.75)
      ) {
        subsumed = true;
        break;
      }
    }

    if (!subsumed) {
      selected.push(candidate);
      if (selected.length >= options.limit) {
        break;
      }
    }
  }

  return {
    topics: selected,
    articlesAnalyzed: windowFilteredCount,
    deduplicatedArticlesCount: prepared.length,
    windowCoverage: buildWindowCoverage(prepared, options.window, selected.length),
  };
}

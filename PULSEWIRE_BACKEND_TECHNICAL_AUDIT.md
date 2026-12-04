# PULSEWIRE – COMPLETE BACKEND TECHNICAL AUDIT
## Phase 1: Existing Backend Architecture & Functionality Analysis

**Audit Scope:** Read-only architectural, security, integration, and migration readiness audit of the existing PulseWire codebase (`backend/` and `frontend/`).  
**Target Migration Architecture:**  
- **Main Application Backend (Target):** Node.js + Express.js + JavaScript/TypeScript + MongoDB Atlas + JWT Authentication  
- **Separate AI/RAG Service (Target):** Python + FastAPI + Sentence Transformers + ChromaDB + Google Gemini API  

---

## 1. Executive Summary

PulseWire is currently a two-tier full-stack web application consisting of a **React + TypeScript + Vite** frontend (`frontend/`) and a **Python 3 + FastAPI** backend (`backend/`) connected to **MongoDB** (configured for MongoDB Atlas via `mongodb+srv://`) and an external news provider (**GNews API v4** or **NewsAPI v2**).

At present, the FastAPI backend is a **monolithic service** handling three distinct responsibilities:
1. **Core News Aggregation & Proxy Layer:** Fetching category headlines and keyword search results from GNews/NewsAPI, normalizing schemas, deduplicating articles, managing an in-memory article cache and feed TTL cache, and spacing outbound GNews requests to avoid `429` rate-limit errors.
2. **User Persistence Layer:** Storing per-user `bookmarks` and `reading_history` in MongoDB using a single static `DEMO_USER_ID` (`demo-user-01`) with no real authentication.
3. **Simulated AI/NLP Layer:** Performing deterministic, rule-based extractive 3-bullet summarization (`summarizer.py`), intent-based single-article Q&A (`answer_article_question`), and rule-based natural-language query parsing (`interpret_discovery_query`) in Python without any external LLM, vector database, or embeddings.

For the planned hybrid migration, **all non-AI responsibilities** (configuration, news provider proxy/normalization/caching, MongoDB user/bookmark/history persistence, JWT authentication, and orchestration) should move to **Node.js + Express.js**, while **AI/RAG responsibilities** (upgraded summarization, Ask This Article RAG, and Conversational Discovery intelligence) should remain in a dedicated **Python + FastAPI AI service** behind Express (`React → Express → Python FastAPI AI`).

---

## 2. Complete Project Structure

Excluding generated/dependency directories (`node_modules/`, `.venv/`, `.git/`, `__pycache__/`, `.pytest_cache/`, `dist/`):

```text
14_quantiphi-vibe-coding/
├── .gitignore                          # Ignores .env, .venv, node_modules, dist, *.tsbuildinfo, __pycache__
├── README.md                           # Setup, env vars, startup commands, API reference, limitations
│
├── backend/
│   ├── .env                            # Local runtime secrets (gitignored; NOT committed)
│   ├── .env.example                    # Template for NEWS_PROVIDER, GNEWS_API_KEY, NEWS_API_KEY, MONGODB_URI, etc.
│   ├── requirements.txt                # Python dependencies (fastapi, uvicorn, httpx, pymongo, pydantic, certifi, etc.)
│   ├── app/
│   │   ├── __init__.py                 # Package marker
│   │   ├── main.py                     # FastAPI app initialization, CORS, global 500 handler, /api/health, router registration
│   │   ├── config.py                   # Loads backend/.env via python-dotenv into cached Settings object
│   │   ├── database.py                 # PyMongo singleton client, Atlas TLS (certifi), index creation, health check
│   │   ├── models.py                   # Pydantic v2 schemas for Article, News, Summarize, Persistence, and Chat
│   │   ├── routers/
│   │   │   ├── __init__.py             # Package marker
│   │   │   ├── news.py                 # /api/news, /api/news/{article_id}, /api/news/{article_id}/summarize
│   │   │   ├── user_data.py            # /api/bookmarks (GET/POST/DELETE), /api/history (GET/POST)
│   │   │   └── chat.py                 # /api/chat/article, /api/chat/discover
│   │   └── services/
│   │       ├── __init__.py             # Package marker
│   │       ├── news_provider.py        # GNews/NewsAPI clients, normalization, dedup, ArticleCache, feed TTL cache, throttling
│   │       ├── article_resolver.py     # Server-side article lookup (cache -> MongoDB -> sanitized fallback)
│   │       ├── summarizer.py           # Rule-based extractive 3-bullet summarizer
│   │       └── chat_service.py         # Simulated context Q&A + natural-language discovery query parser
│   └── tests/
│       └── test_api.py                 # 11 FastAPI TestClient integration tests (mongomock + mocked httpx)
│
└── frontend/
    ├── .env.example                    # VITE_API_BASE_URL=http://localhost:8000
    ├── index.html                      # HTML shell loading Google Fonts (Inter, Newsreader)
    ├── package.json                    # React 19, Vite 8, Tailwind CSS v4, Lucide Icons, TypeScript
    ├── package-lock.json               # npm lockfile
    ├── tsconfig.json                   # Strict TypeScript compiler config
    ├── tsconfig.tsbuildinfo            # TypeScript incremental build cache (gitignored)
    ├── vite.config.ts                  # Vite + React + Tailwind plugin + dev proxy (/api -> http://localhost:8000)
    └── src/
        ├── main.tsx                    # React root mount wrapped in <StrictMode>
        ├── index.css                   # Tailwind CSS v4 import and editorial font helper (.font-editorial)
        ├── vite-env.d.ts               # Vite client ambient types
        ├── App.tsx                     # Root component: state management, feed/bookmarks/history views, infinite scroll
        ├── api/
        │   └── client.ts               # Typed fetch wrapper (ApiError, newsApi.*)
        ├── hooks/
        │   └── useInfiniteScroll.ts    # IntersectionObserver hook for pagination
        ├── types/
        │   └── news.ts                 # TypeScript interfaces mirroring backend Pydantic schemas
        ├── utils/
        │   └── format.ts               # Relative and exact date/time formatters
        └── components/
            ├── Header.tsx              # Top nav (Discover, Bookmarks, Reading History) + health status badges
            ├── CategoryBar.tsx         # Sticky category filter (Tech, Finance, Global, Sports)
            ├── DiscoveryChat.tsx       # Feature 2 UI: natural-language news search bar + sample prompts
            ├── ArticleCard.tsx         # Article card + inline expandable 3-bullet summary + bookmark/read buttons
            ├── ArticleSkeleton.tsx     # Loading skeleton card
            ├── ReadingModal.tsx        # Article reading modal + preview notice + Bookmark/History/External link
            ├── ArticleChatbot.tsx      # Feature 1 UI: Ask This Article chat panel inside ReadingModal
            └── SavedView.tsx           # Shared grid view for Bookmarks and Reading History
```

---

## 3. Backend Architecture

The backend follows a **layered Router → Service → Data/External-API architecture**:

```text
HTTP Request
   │
   ▼
[FastAPI App: app/main.py]
   ├── CORSMiddleware (origins from CORS_ORIGINS)
   ├── Global Exception Handler (unhandled -> 500 JSON)
   └── Routers (HTTP validation, status code mapping, response shaping)
         ├── app/routers/news.py
         ├── app/routers/user_data.py
         └── app/routers/chat.py
               │
               ▼
         [Services Layer]
         ├── services/news_provider.py     ──► httpx AsyncClient ──► GNews / NewsAPI
         ├── services/article_resolver.py  ──► article_cache ──► database.py ──► MongoDB
         ├── services/summarizer.py        ──► Pure Python extractive NLP
         └── services/chat_service.py      ──► Pure Python rules + news_provider.py
```

**Key Architectural Observations:**
- **No Auth Middleware / No User Model:** User identity is a single static string `DEMO_USER_ID` (default `"demo-user-01"`).
- **Mixed Sync and Async Endpoints:** `news.py` and `chat.py` declare `async def` handlers (using `httpx.AsyncClient` and `asyncio.sleep`), while `user_data.py` and `/api/health` declare synchronous `def` handlers (using synchronous `pymongo.MongoClient`, which FastAPI automatically executes in its AnyIO worker threadpool).
- **Dual In-Memory State:** `article_cache` (bounded FIFO `OrderedDict`, max 1000) and `_feed_cache` (unbounded `dict` with 60s TTL for GNews) live inside Python process memory, meaning state is lost on restart and cannot be shared across multiple worker processes.

---

## 4. FastAPI Application Initialization

Inspected in `backend/app/main.py` and `backend/app/config.py`:

- **App Creation (`main.py:14-18`):**
  ```python
  app = FastAPI(
      title="PulseWire News Aggregator API",
      version="1.0.0",
      description="...",
  )
  ```
- **Application Lifecycle:** No `@app.on_event("startup"/"shutdown")` or `lifespan` context manager is implemented. MongoDB connections and indexes are created **lazily on the first database call**, and `httpx.AsyncClient` is instantiated per request (`async with httpx.AsyncClient(...)`) rather than shared across app lifespan.
- **Configuration (`config.py:6-31`):**
  - `load_dotenv(BASE_DIR / ".env")` loads `backend/.env` at module import time.
  - `Settings` class reads `NEWS_PROVIDER`, `GNEWS_API_KEY`, `NEWS_API_KEY`, `MONGODB_URI`, `MONGODB_DB_NAME`, `DEMO_USER_ID`, and `CORS_ORIGINS`.
  - `get_settings()` uses `@lru_cache(maxsize=1)`.
- **CORS Middleware (`main.py:20-26`):**
  - `allow_origins=settings.cors_origins` (default `["http://localhost:5173", "http://127.0.0.1:5173"]`)
  - `allow_credentials=True`
  - `allow_methods=["GET", "POST", "DELETE", "OPTIONS"]`
  - `allow_headers=["Content-Type", "Authorization"]`
- **Global Exception Handling (`main.py:29-34`):**
  - `@app.exception_handler(Exception)` catches any unhandled exception and returns HTTP `500` with `{"detail": "An unexpected internal server error occurred."}`. No logging is performed inside this handler.
- **Dependency Injection:** FastAPI `Depends(...)` is **not used** anywhere in the codebase. Services and routers call `get_settings()` and `get_database()` directly as module functions.
- **Router Registration (`main.py:54-56`):** Registers `news.router`, `user_data.router`, and `chat.router`.
- **Health Check (`main.py:37-51`):** `GET /api/health` runs `check_database_health()` (forces a MongoDB `ping`) and `resolve_provider()` (checks whether an API key is configured without returning the key), returning status JSON.

---

## 5. Complete Router Inventory

### Router 1: Root App (`backend/app/main.py`)
- **Prefix:** None (registered directly on `app`)
- **Endpoints:**
  - `GET /api/health` — Returns `{status, database, newsProvider, demoUserId}`. Status `200`. Auth: None. Calls `check_database_health()` (DB `ping`) and `resolve_provider()` (no external HTTP call).

### Router 2: News Router (`backend/app/routers/news.py`)
- **Prefix:** `/api/news` (`tags=["news"]`)
- **Endpoints:**
  1. `GET /api/news` (`get_news`)
     - Query params: `category: str = "Tech"`, `page: int = Query(1, ge=1, le=50)`, `limit: int = Query(10, ge=1, le=20)`
     - Response schema: `PaginatedNewsResponse`
     - Status codes: `200`, `400` (invalid category), `422` (invalid query bounds), `502` (upstream failure), `503` (missing API key)
     - Auth: None
     - Services called: `normalize_category`, `fetch_news_by_category`
     - DB ops: None; External API: GNews `/top-headlines` or NewsAPI `/top-headlines`
  2. `GET /api/news/{article_id}` (`get_article_detail`)
     - Path param: `article_id: str`
     - Response schema: `Article`
     - Status codes: `200`, `404`
     - Auth: None
     - Services called: `resolve_trusted_article(article_id)`
     - DB ops: Read fallback against `bookmarks` / `reading_history` if cache misses
  3. `POST /api/news/{article_id}/summarize` (`summarize_article`)
     - Path param: `article_id: str`; Body: `Optional[SummarizeRequest]`
     - Response schema: `SummarizeResponse` (strictly 3 bullets)
     - Status codes: `200`, `404`, `422`
     - Auth: None
     - Services called: `resolve_trusted_article`, `article_cache.put`, `generate_three_bullet_summary`
     - DB ops: Read fallback via `resolve_trusted_article`; External API: None

### Router 3: User Data Router (`backend/app/routers/user_data.py`)
- **Prefix:** `/api` (`tags=["persistence"]`)
- **Endpoints:**
  1. `GET /api/bookmarks` (`list_bookmarks`)
     - Query param: `limit: int = Query(50, ge=1, le=200)`
     - Response schema: Untyped `dict` `{bookmarks: list[SavedArticleRecord], count: int, userId: str}`
     - Status codes: `200`, `500`, `503`
     - Auth: None (uses `settings.demo_user_id`)
     - DB ops: `db["bookmarks"].find({"userId": user_id}, {"_id": 0}).sort("savedAt", -1).limit(limit)`
  2. `POST /api/bookmarks` (`add_bookmark`)
     - Body: `ArticleReferenceRequest` (`articleId`, optional `article`)
     - Response schema: Untyped `dict` `{message, alreadyExists, bookmark: SavedArticleRecord}`
     - Status codes: `200`, `404`, `422`, `500`, `503`
     - Auth: None
     - Services called: `resolve_trusted_article(payload.articleId, payload.article)`
     - DB ops: `find_one` duplicate check + `insert_one` on `bookmarks`
  3. `DELETE /api/bookmarks/{article_id}` (`remove_bookmark`)
     - Path param: `article_id: str`
     - Response schema: Untyped `dict` `{message, articleId}`
     - Status codes: `200`, `404`, `500`, `503`
     - Auth: None
     - DB ops: `db["bookmarks"].delete_one({"userId": user_id, "articleId": article_id})`
  4. `GET /api/history` (`list_history`)
     - Query param: `limit: int = Query(50, ge=1, le=200)`
     - Response schema: Untyped `dict` `{history: list[HistoryRecord], count: int, userId: str}`
     - Status codes: `200`, `500`, `503`
     - Auth: None
     - DB ops: `db["reading_history"].find({"userId": user_id}, {"_id": 0}).sort("viewedAt", -1).limit(limit)`
  5. `POST /api/history` (`record_history`)
     - Body: `ArticleReferenceRequest` (`articleId`, optional `article`)
     - Response schema: Untyped `dict` `{message, entry: HistoryRecord}`
     - Status codes: `200`, `404`, `422`, `500`, `503`
     - Auth: None
     - Services called: `resolve_trusted_article(payload.articleId, payload.article)`
     - DB ops: `db["reading_history"].update_one({"userId": user_id, "articleId": article.id}, {"$set": record}, upsert=True)`

### Router 4: Chat Router (`backend/app/routers/chat.py`)
- **Prefix:** `/api/chat` (`tags=["chat"]`)
- **Endpoints:**
  1. `POST /api/chat/article` (`chat_with_article`)
     - Body: `ArticleChatRequest` (`articleId`, `question`, optional `articleContext`)
     - Response schema: `ArticleChatResponse`
     - Status codes: `200`, `404`, `422`
     - Auth: None
     - Services called: `resolve_trusted_article`, `answer_article_question`
     - DB ops: Read fallback via `resolve_trusted_article`; External API: None
  2. `POST /api/chat/discover` (`discover_news`)
     - Body: `DiscoverChatRequest` (`query`, `page=1`, `limit=10`)
     - Response schema: `DiscoverChatResponse`
     - Status codes: `200`, `422`, `502`, `503`
     - Auth: None
     - Services called: `interpret_discovery_query`, then either `fetch_news_by_category` or `search_news_by_query`
     - DB ops: None; External API: GNews `/top-headlines` or `/search` (or NewsAPI equivalent)

---

## 6. Complete API Endpoint Inventory

| Method | Endpoint | Router | Purpose | Request | Response | Database Operations | Authentication |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `GET` | `/api/health` | `main.py` | Service, DB & news provider health | None | `{status, database, newsProvider, demoUserId}` | `admin.command("ping")` + index check | None |
| `GET` | `/api/news` | `news.py` | Fetch paginated category news | Query: `category`, `page`, `limit` | `PaginatedNewsResponse` | None | None |
| `GET` | `/api/news/{article_id}` | `news.py` | Fetch single article details | Path: `article_id` | `Article` | Fallback `find_one` in `bookmarks` / `reading_history` | None |
| `POST` | `/api/news/{article_id}/summarize` | `news.py` | Generate 3-bullet extractive summary | Path: `article_id`; Optional JSON `SummarizeRequest` | `SummarizeResponse` | Fallback `find_one` via `resolve_trusted_article` | None |
| `GET` | `/api/bookmarks` | `user_data.py` | List user's saved bookmarks | Query: `limit` (`1..200`) | `{bookmarks, count, userId}` | `bookmarks.find().sort("savedAt", -1)` | None (`demoUserId`) |
| `POST` | `/api/bookmarks` | `user_data.py` | Save bookmark (deduplicated) | JSON `ArticleReferenceRequest` | `{message, alreadyExists, bookmark}` | Fallback `find_one` + `bookmarks.find_one` + `insert_one` | None (`demoUserId`) |
| `DELETE` | `/api/bookmarks/{article_id}` | `user_data.py` | Remove a saved bookmark | Path: `article_id` | `{message, articleId}` | `bookmarks.delete_one` | None (`demoUserId`) |
| `GET` | `/api/history` | `user_data.py` | List user's reading history | Query: `limit` (`1..200`) | `{history, count, userId}` | `reading_history.find().sort("viewedAt", -1)` | None (`demoUserId`) |
| `POST` | `/api/history` | `user_data.py` | Record/refresh article view time | JSON `ArticleReferenceRequest` | `{message, entry}` | Fallback `find_one` + `reading_history.update_one(..., upsert=True)` | None (`demoUserId`) |
| `POST` | `/api/chat/article` | `chat.py` | Q&A grounded in article context | JSON `ArticleChatRequest` | `ArticleChatResponse` | Fallback `find_one` via `resolve_trusted_article` | None |
| `POST` | `/api/chat/discover` | `chat.py` | Natural-language news search | JSON `DiscoverChatRequest` | `DiscoverChatResponse` | None | None |

### Inventory Audit Findings
- **Duplicate Endpoints:** None.
- **Unused Endpoints (verified against `frontend/src/` and `backend/`):**
  - `GET /api/news/{article_id}` is **not called anywhere in `frontend/src/`** (neither in `client.ts` nor components). It is only exercised in `backend/tests/test_api.py`. The frontend opens Reading Mode directly with the `Article` object already in React state.
- **Inconsistent Response Formats:**
  - `news.py` and `chat.py` enforce explicit Pydantic `response_model` schemas.
  - `user_data.py` and `/api/health` return raw `dict[str, object]` without `response_model` declarations.
  - `POST /api/bookmarks` returns HTTP `200` on resource creation instead of `201`.
- **Incomplete / Edge-Case Endpoints:**
  - `POST /api/chat/discover` accepts `page` and `limit`, but `DiscoverChatResponse` omits `page` and `hasMore`, preventing pagination in discovery search mode.
  - `POST /api/news/{article_id}/summarize` skips `resolve_trusted_article`'s HTML/URL sanitization when falling back to `SummarizeRequest` and writes a synthetic `Article` (`url="https://example.com"`) into `article_cache`.

---

## 7. Service Layer Analysis

### 1. `backend/app/services/news_provider.py`
- **`ArticleCache` (`put`, `put_many`, `get`)**: Bounded FIFO/LRU-like `OrderedDict` cache (`max_size=1000`). Used by `_fetch_gnews`, `_fetch_newsapi`, `news.py`, and `article_resolver.py`.
- **`normalize_category(raw_category)`**: Maps aliases (`tech`/`technology` → `Tech`, `finance`/`business` → `Finance`, `global`/`world`/`general` → `Global`, `sports`/`sport` → `Sports`); raises `ValueError` otherwise. Called by `news.py`, `fetch_news_by_category`, `chat_service.py`.
- **`_clean_text`, `_clean_content`, `_normalize_timestamp`, `_normalize_image_url`, `_build_article_id`**: Pure normalization helpers. `_build_article_id` computes `sha256(lowercase_url)[:16]`. `_clean_content` strips `[+N chars]` and computes `hasFullContent`.
- **`normalize_gnews_article` / `normalize_newsapi_article`**: Converts provider JSON into `Article`, filtering `[Removed]` items or non-HTTP URLs.
- **`_deduplicate_articles(articles)`**: Deduplicates within a batch by `article.id` and `article.title.lower()`.
- **`resolve_provider()`**: Reads `Settings` (`config.py`) and returns `("gnews"|"newsapi", api_key)` or raises `ProviderConfigError`. Called by `main.py` (`/api/health`), `fetch_news_by_category`, `search_news_by_query`.
- **`_fetch_gnews(endpoint, params, category_label)`**: Checks 60s `_feed_cache`, acquires `_gnews_lock`, double-checks cache, enforces `1.15s` spacing, calls GNews via `httpx.AsyncClient(timeout=10.0)`, normalizes, deduplicates, populates `article_cache` and `_feed_cache`.
- **`_fetch_newsapi(endpoint, params, category_label)`**: Calls NewsAPI via `httpx.AsyncClient(timeout=10.0)`, normalizes, deduplicates, populates `article_cache`. *(Note: lacks `_feed_cache` and request spacing.)*
- **`fetch_news_by_category(category, page, limit)`**: Called by `news.py` and `chat.py` (when `useCategoryHeadlines=True`).
- **`search_news_by_query(query, page, limit, category_label)`**: Called by `chat.py` for keyword/topic discovery via GNews `/search` or NewsAPI `/everything`.

### 2. `backend/app/services/article_resolver.py`
- **`_sanitize_text(value)`**: Strips `<...>` HTML tags and normalizes whitespace.
- **`resolve_trusted_article(article_id, fallback=None)`**:
  - Called by `news.py` (`get_article_detail`, `summarize_article`), `user_data.py` (`add_bookmark`, `record_history`), and `chat.py` (`chat_with_article`).
  - Lookup priority:
    1. `article_cache.get(article_id)`
    2. MongoDB `bookmarks` and `reading_history` for `(userId, articleId)` (silently skips if DB unavailable)
    3. Validated & HTML-sanitized `fallback` (only if `fallback.id == article_id`, `url` starts with `http(s)://`, and `title` is non-empty).

### 3. `backend/app/services/summarizer.py`
- **`_tokenize`, `_truncate_clean`, `_split_sentences`, `_jaccard`**: Text preprocessing helpers.
- **`generate_three_bullet_summary(article)`**:
  - Called by `news.py` (`summarize_article`) and `chat_service.py` (`answer_article_question`).
  - Splits `description` and `content` into sentences (minimum 4 words), removes duplicates with Jaccard similarity `> 0.65`, scores sentences (`headline_overlap * 1.4 + numeric_bonus(1.2) + position_bonus + length_penalty`), sorts top 3 in original order, truncates to 190 chars, and pads with grounded metadata bullets so **exactly 3 strings** are always returned.
  - Pure CPU/Python logic; no DB, no external API, no LLM.

### 4. `backend/app/services/chat_service.py`
- **`answer_article_question(article, question)`**:
  - Called by `chat.py` (`chat_with_article`). Depends on `summarizer.py` (`STOPWORDS`, `_split_sentences`, `_tokenize`, `generate_three_bullet_summary`).
  - Rule-based intent routing across 6 branches: simple/ELI5, main point/summary, numeric findings, category implications (`CATEGORY_IMPLICATION_CONTEXT`), metadata (author/source/date), and keyword-overlap sentence matching with fallback disclaimer.
- **`interpret_discovery_query(raw_query)`**:
  - Called by `chat.py` (`discover_news`). Depends on `news_provider.normalize_category` and `summarizer.STOPWORDS`.
  - Strips punctuation and `FILLER_WORDS`, scores tokens against `CATEGORY_KEYWORDS` (`Tech`, `Finance`, `Sports`, `Global`), expands `"ai"` and `"ml"`, determines `useCategoryHeadlines` if only category words were present, and returns structured query metadata.

---

## 8. Pydantic Models and Validation

Defined in `backend/app/models.py`:

| Model | Fields & Types | Constraints / Defaults | Used By |
| --- | --- | --- | --- |
| `Article` | `id: str`, `title: str`, `description: str`, `content: str`, `imageUrl: Optional[str]`, `source: str`, `author: str`, `publishedAt: str`, `category: str`, `url: str`, `hasFullContent: bool` | Defaults: `description=""`, `content=""`, `imageUrl=None`, `source="Unknown Source"`, `author="Staff Reporter"`, `category="Global"`, `hasFullContent=False` | All routers & services; embedded inside `SavedArticleRecord`, `HistoryRecord`, `ArticleReferenceRequest`, `ArticleChatRequest` |
| `PaginatedNewsResponse` | `articles: list[Article]`, `page: int`, `limit: int`, `totalResults: int`, `hasMore: bool`, `category: str`, `provider: str` | All required | `GET /api/news` |
| `SummarizeRequest` | `title: Optional[str]`, `description: Optional[str]`, `content: Optional[str]` | `max_length`: 500, 3000, 15000 | `POST /api/news/{id}/summarize` |
| `SummarizeResponse` | `articleId: str`, `bullets: list[str]`, `mode: str`, `disclaimer: str` | `bullets`: `min_length=3, max_length=3`; `mode="simulated-ai"` | `POST /api/news/{id}/summarize` |
| `ArticleReferenceRequest` | `articleId: str`, `article: Optional[Article]` | `articleId`: `min_length=1, max_length=256` | `POST /api/bookmarks`, `POST /api/history` |
| `SavedArticleRecord` | `userId: str`, `articleId: str`, `article: Article`, `savedAt: str` | All required | `GET/POST /api/bookmarks` |
| `HistoryRecord` | `userId: str`, `articleId: str`, `article: Article`, `viewedAt: str` | All required | `GET/POST /api/history` |
| `ArticleChatRequest` | `articleId: str`, `question: str`, `articleContext: Optional[Article]` | `articleId`: 1..256 chars; `question`: 2..500 chars + `strip_question` validator rejecting <2 non-whitespace chars | `POST /api/chat/article` |
| `ArticleChatResponse` | `articleId: str`, `question: str`, `answer: str`, `mode: str`, `disclaimer: str` | `mode="simulated-context-qa"` | `POST /api/chat/article` |
| `DiscoverChatRequest` | `query: str`, `page: int`, `limit: int` | `query`: 2..300 chars + `strip_query` validator; `page=1` (1..20), `limit=10` (1..20) | `POST /api/chat/discover` |
| `DiscoverChatResponse` | `query: str`, `interpretedCategory: Optional[str]`, `extractedKeywords: list[str]`, `searchQueryUsed: str`, `explanation: str`, `articles: list[Article]`, `totalResults: int`, `provider: str`, `mode: str` | `mode="simulated-query-interpreter"` | `POST /api/chat/discover` |

*(Note: `AllowedCategory = Literal["Tech", "Finance", "Global", "Sports"]` is defined in `models.py:4` but not imported/used in routers; `news.py` instead accepts `str` and calls `normalize_category` so aliases like `"technology"` work.)*

---

## 9. MongoDB Architecture

Inspected in `backend/app/database.py` and `backend/app/routers/user_data.py`:

- **Connection Initialization (`database.py:26-59`):**
  - Uses synchronous `pymongo.MongoClient` stored in module global `_client`.
  - Timeouts: `serverSelectionTimeoutMS=8000`, `connectTimeoutMS=8000`, `socketTimeoutMS=10000`.
  - Atlas TLS: If `MONGODB_URI` starts with `mongodb+srv://`, passes `tlsCAFile=certifi.where()`.
  - Database name: `settings.mongodb_db_name` (default `"news_aggregator"`).
  - Test hook: `set_database_override(db)` swaps `_db_override` (used by `mongomock` in `pytest`).
- **Collections & Document Schemas (Inferred from Pydantic Models):**
  1. **`bookmarks`**:
     ```json
     {
       "userId": "demo-user-01",
       "articleId": "27ee58621a7fd3db",
       "article": { "id": "...", "title": "...", "description": "...", "content": "...", "imageUrl": "...", "source": "...", "author": "...", "publishedAt": "...", "category": "...", "url": "...", "hasFullContent": false },
       "savedAt": "2026-12-01T16:00:00Z"
     }
     ```
  2. **`reading_history`**:
     ```json
     {
       "userId": "demo-user-01",
       "articleId": "27ee58621a7fd3db",
       "article": { "...full embedded Article snapshot..." },
       "viewedAt": "2026-12-01T16:01:00Z"
     }
     ```
  - **Relationship Pattern:** Embedded denormalized document design (no separate `articles` or `users` collection; the full `Article` snapshot is embedded in both `bookmarks` and `reading_history` so saved views remain self-contained even after `article_cache` expires or restarts).
- **Indexes (`_ensure_indexes` in `database.py:62-88`):**
  - `bookmarks`:
    - `uniq_user_bookmark`: `(userId ASC, articleId ASC)` with `unique=True`
    - `user_bookmarks_recent`: `(userId ASC, savedAt DESC)`
  - `reading_history`:
    - `uniq_user_history`: `(userId ASC, articleId ASC)` with `unique=True`
    - `user_history_recent`: `(userId ASC, viewedAt DESC)`
- **Read vs. Write Operations:**
  - **Read-only:** `GET /api/health` (`ping`), `GET /api/bookmarks` (`find`), `GET /api/history` (`find`), fallback lookup in `resolve_trusted_article` (`find_one`).
  - **Write:** `POST /api/bookmarks` (`insert_one`), `DELETE /api/bookmarks/{id}` (`delete_one`), `POST /api/history` (`update_one` with `upsert=True`), `_ensure_indexes` (`create_index` once per process).
- **Error Handling & Lifecycle:**
  - Any `PyMongoError` during connection/ping/index creation resets `_client = None` and `_indexes_ready = False`, raising `DatabaseUnavailableError` → mapped to HTTP `503` in `user_data.py` or `"unavailable"` in `/api/health`.
  - `_client` is never explicitly closed on shutdown.

---

## 10. Frontend-Backend Integration

Inspected in `frontend/vite.config.ts`, `frontend/src/api/client.ts`, `frontend/src/App.tsx`, and components:

- **API Base URL Configuration:**
  - `client.ts:13`: `const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");`
  - In local dev (without `frontend/.env`), `API_BASE` is `""`, so relative `/api/...` calls hit Vite's dev proxy (`vite.config.ts:9-14`), which forwards `/api` to `http://localhost:8000`.
- **HTTP Client (`client.ts:25-58`):**
  - Native `fetch` wrapper `request<T>(path, init)` setting `Content-Type: application/json`, catching network failures (`ApiError(..., 0)`), parsing JSON, and throwing `ApiError(data.detail, response.status)` on `!response.ok`.
  - **Auth Headers:** None sent.
- **Loading & Error States:**
  - Feed loading: `ArticleSkeleton` grid (`feedLoading`) and bottom spinner (`loadingMore`).
  - Errors: Inline error banners with Retry buttons (`App.tsx`, `SavedView.tsx`), inline card/chat error boxes (`ArticleCard.tsx`, `DiscoveryChat.tsx`, `ArticleChatbot.tsx`), auto-dismissing 3.5s toast notifications (`App.tsx:70-74`).

| Frontend Feature | Frontend API Function | Backend Endpoint | Backend Router | Status |
| --- | --- | --- | --- | --- |
| Health Status Badges (`Header.tsx`) | `newsApi.getHealth()` | `GET /api/health` | `main.py` | Active |
| Category News Feed & Infinite Scroll (`App.tsx`) | `newsApi.getNews(category, page, 9)` | `GET /api/news` | `news.py` | Active |
| *Single Article Detail* | *(Not called by frontend)* | `GET /api/news/{id}` | `news.py` | **Unused by frontend** |
| 3-Point Card Summary (`ArticleCard.tsx`) | `newsApi.summarizeArticle(article)` | `POST /api/news/{id}/summarize` | `news.py` | Active |
| Load Bookmarks (`App.tsx`, `SavedView.tsx`) | `newsApi.getBookmarks()` | `GET /api/bookmarks` | `user_data.py` | Active |
| Save Bookmark (`ArticleCard.tsx`, `ReadingModal.tsx`) | `newsApi.addBookmark(article)` | `POST /api/bookmarks` | `user_data.py` | Active |
| Remove Bookmark (`ArticleCard.tsx`, `ReadingModal.tsx`) | `newsApi.removeBookmark(articleId)` | `DELETE /api/bookmarks/{id}` | `user_data.py` | Active |
| Load Reading History (`App.tsx`, `SavedView.tsx`) | `newsApi.getHistory()` | `GET /api/history` | `user_data.py` | Active |
| Log History (`App.tsx`, `ReadingModal.tsx`) | `newsApi.addToHistory(article)` | `POST /api/history` | `user_data.py` | Active |
| Ask This Article (`ArticleChatbot.tsx`) | `newsApi.askArticle(article, question)` | `POST /api/chat/article` | `chat.py` | Active |
| Conversational Discovery (`DiscoveryChat.tsx`) | `newsApi.discoverNews(query, page, limit)` | `POST /api/chat/discover` | `chat.py` | Active |

**Critical Frontend Response Dependencies (Must Be Preserved in Express):**
- Error responses **must** return `{ "detail": "<string>" }` because `client.ts:50-53` specifically reads `data.detail`.
- `Header.tsx` expects `health.database.status === "connected"` and `health.newsProvider.status === "configured"` + `health.newsProvider.provider`.
- `App.tsx` depends on:
  - `PaginatedNewsResponse`: `articles`, `page`, `hasMore`
  - `addBookmark`: `{ bookmark, alreadyExists }`
  - `getBookmarks`: `{ bookmarks: [{ articleId, article, savedAt, userId }] }`
  - `addToHistory`: `{ entry }` and `getHistory`: `{ history: [{ articleId, article, viewedAt, userId }] }`
  - `summarizeArticle`: `{ articleId, bullets }` (3 strings)
  - `askArticle`: `{ answer }`
  - `discoverNews`: `{ query, explanation, articles }`

---

## 11. Existing Feature Implementation Status

| # | Feature | Status | Key Files | Implementation Approach & Limitations |
| --- | --- | --- | --- | --- |
| 1 | **News Aggregation** | **Implemented** | `news.py`, `news_provider.py`, `App.tsx` | Live GNews v4 & NewsAPI v2 integration normalized to `Article`. Free-tier GNews/NewsAPI truncate article bodies (`hasFullContent=False`). |
| 2 | **Category-based News Feed** | **Implemented** | `CategoryBar.tsx`, `news_provider.py` | Sticky bar (`Tech`, `Finance`, `Global`, `Sports`) mapped to provider categories. |
| 3 | **Pagination** | **Implemented** | `news.py`, `App.tsx` | Backend `page` & `limit` (`PAGE_LIMIT=9`) + `hasMore = (page * limit) < total and len(articles) > 0`. Discovery search results are not paginated in UI. |
| 4 | **Infinite Scrolling** | **Implemented** | `useInfiniteScroll.ts`, `App.tsx` | `IntersectionObserver` (`rootMargin: "240px"`) + `Set` ID deduplication across pages + manual "Load more stories" button. |
| 5 | **Article Reading Mode** | **Implemented** | `ReadingModal.tsx`, `App.tsx` | Modal with Escape/backdrop close, hero image fallback, truncated preview disclaimer, external publisher link, Bookmark/History controls. |
| 6 | **Bookmarks** | **Implemented** | `user_data.py`, `SavedView.tsx`, `ArticleCard.tsx` | MongoDB `bookmarks` collection, unique `(userId, articleId)` index, `alreadyExists` duplicate prevention, delete endpoint. Scoped only to `DEMO_USER_ID`. |
| 7 | **Reading History** | **Implemented** | `user_data.py`, `SavedView.tsx`, `App.tsx` | Auto-logged silently when opening `ReadingModal` + manual button; MongoDB `update_one(..., upsert=True)` updates `viewedAt` without duplicates. No delete/clear history endpoint. |
| 8 | **Extractive Summarizer** | **Implemented (Simulated AI)** | `summarizer.py`, `news.py`, `ArticleCard.tsx` | Deterministic extractive sentence scoring returning 3 bullets. No LLM/transformer; summary quality depends on truncated API snippets. |
| 9 | **Ask the Article Chatbot** | **Implemented (Simulated AI)** | `chat_service.py`, `chat.py`, `ArticleChatbot.tsx` | Rule-based 6-intent matcher + token overlap over article snippet. No LLM, no embeddings, no multi-turn conversation memory on backend. |
| 10 | **Discover News Chatbot** | **Implemented (Simulated AI)** | `chat_service.py`, `chat.py`, `DiscoveryChat.tsx` | Rule-based keyword-to-category scorer + filler-word removal + `ai`/`ml` expansion → GNews/NewsAPI search. No semantic/RAG search. |
| 11 | **MongoDB Persistence** | **Implemented** | `database.py`, `user_data.py` | PyMongo with Atlas `mongodb+srv://` + `certifi`, unique indexes, `503` degradation. Single demo user only (no auth/JWT). |
| 12 | **API Caching** | **Partially Implemented** | `news_provider.py`, `App.tsx` | GNews has 60s `_feed_cache` (unbounded dict); `ArticleCache` (max 1000); frontend caches summaries. **NewsAPI has no feed cache.** |
| 13 | **Rate Limiting** | **Partially Implemented** | `news_provider.py` | Outbound spacing (`1.15s` + `asyncio.Lock`) exists **only** for GNews. **Zero inbound client rate limiting** on FastAPI endpoints and no spacing for NewsAPI. |

---

## 12. External API Integrations

1. **GNews API v4 (`https://gnews.io/api/v4/`)**
   - Endpoints used: `top-headlines` (category feed) and `search` (conversational discovery).
   - Params: `category`/`q`, `lang="en"`, `max=limit`, `page=page`, `apikey`.
   - Client: `httpx.AsyncClient(timeout=10.0)` (per request).
   - Errors mapped: `401/403`, `429`, `>=400`, `httpx.HTTPError`, `ValueError` (invalid JSON) → `ProviderUpstreamError` (`502`).
   - Retry behavior: **None** (returns `502` immediately on error; relies on proactive `1.15s` spacing lock to prevent `429`).
2. **NewsAPI v2 (`https://newsapi.org/v2/`)**
   - Endpoints used: `top-headlines` (category feed) and `everything` (`sortBy="publishedAt"`, search).
   - Params: `category`/`q`, `language="en"`, `pageSize=limit`, `page=page`, `apiKey`.
   - Client: `httpx.AsyncClient(timeout=10.0)`.
   - Errors mapped: HTTP `>=400`, `payload["status"] == "error"`, network/JSON errors → `ProviderUpstreamError` (`502`).
   - Retry/Cache/Spacing: **None**.
3. **MongoDB / MongoDB Atlas (`pymongo` + `dnspython` + `certifi`)**
   - Connection via `MONGODB_URI` (`8000ms` timeouts, `tlsCAFile=certifi.where()` for `mongodb+srv://`).
4. **Other Third-Party Integrations:**
   - Frontend loads Google Fonts (`Inter` and `Newsreader`) in `frontend/index.html`. No LLM APIs, no vector DBs, no auth providers exist yet.

---

## 13. Caching and Rate Limiting

- **Implemented:**
  - `_feed_cache` in `news_provider.py`: Keyed by `("gnews", endpoint, category_label, tuple(sorted(params_without_apikey)))`, `60.0s` TTL checked via `time.monotonic()`. Double-checked inside `async with _gnews_lock:` to deduplicate concurrent requests (e.g., React StrictMode double-mounts).
  - `ArticleCache`: `OrderedDict` capped at `1000` articles (`popitem(last=False)` eviction).
  - Outbound GNews spacing: `_gnews_lock` + `await asyncio.sleep(1.15 - elapsed)`.
  - Frontend summary state cache: `summaries[article.id]` in `App.tsx`.
- **Missing / Bottlenecks:**
  - `_feed_cache` has **no size cap and no background sweep** of expired keys (memory grows monotonically with distinct search queries).
  - `_gnews_lock` serializes **all** outbound GNews requests globally (`1.15s` each), which limits throughput under multi-user traffic (intentional for single free-tier key, bottleneck at scale).
  - **No inbound API rate limiting** (e.g., `slowapi` / IP throttling) on `/api/news`, `/api/chat/*`, or `/api/bookmarks`.
  - **No caching on NewsAPI** calls.
  - **Synchronous PyMongo** inside `user_data.py` runs on threadpool threads rather than async `motor`; no pagination cursor UI beyond `limit=50`.
  - **Lazy `_gnews_lock` initialization** (`_gnews_lock = asyncio.Lock()` inside async fn) could theoretically race if two coroutines hit `is None` simultaneously before yielding (low risk in Python single-thread event loop, though cleaner in app lifespan).

---

## 14. Security Audit

| Severity | Finding | Location | Details |
| --- | --- | --- | --- |
| **High** | **No Authentication or Authorization** | `user_data.py`, `config.py`, `main.py` | Every request uses static `DEMO_USER_ID` (`demo-user-01`). Any caller can read, add, or delete bookmarks and history without credentials. |
| **Medium** | **No Inbound Rate Limiting** | All routers | Publicly exposed endpoints (`/api/news`, `/api/chat/discover`, `/api/bookmarks`) have no per-IP throttling; an attacker can exhaust GNews daily quota or flood MongoDB. |
| **Medium** | **Client Fallback Trust & Cache Injection** | `news.py:72-93`, `article_resolver.py:45-68` | `summarize_article` bypasses `resolve_trusted_article`'s URL/HTML sanitization when building a fallback `Article` from `SummarizeRequest`, and inserts it into shared `article_cache` with `url="https://example.com"`. Also, `article_resolver.py` trusts `fallback` if `fallback.id == article_id`, allowing a client to supply modified text under an uncached `articleId`. |
| **Medium** | **No Structured Security/Error Logging** | `main.py:29-34`, routers | `unhandled_exception_handler` swallows exceptions without logging; no audit trail or failed-request monitoring exists. |
| **Low** | **Regex-only HTML Sanitization** | `article_resolver.py:11-15` | `HTML_TAG_RE = re.compile(r"<[^>]+>")` is simple regex stripping (React auto-escapes text in JSX, mitigating XSS, though stored DB strings rely on consumer escaping). |
| **Pass / Good** | **Secret & Error Protection** | `.gitignore`, `config.py`, `main.py`, `news_provider.py` | `.env` is properly gitignored; `GNEWS_API_KEY`/`MONGODB_URI` are never logged or returned to frontend; `500`/`502`/`503` responses return sanitized messages without stack traces. External URLs are checked for `http://` or `https://` and opened with `rel="noopener noreferrer"`. PyMongo queries use parameterized dicts (no string concatenation / NoSQL `$where` injection). |

---

## 15. Testing and Code Quality

- **Backend Tests (`backend/tests/test_api.py`):**
  - Framework: `pytest` (`9.2.0`) + FastAPI `TestClient` + `mongomock` + `unittest.mock.AsyncMock` / `patch`.
  - **11 tests** covering: `/api/health`, GNews normalization/deduplication, NewsAPI normalization/`[Removed]` filtering, invalid category `400`, missing API key `503`, upstream `429` → `502`, 3-bullet summarization, bookmark/history CRUD + deduplication, DB-unavailable `503`, Ask This Article Q&A, Conversational Discovery, and `GET /api/news/{id}` + `404` edge cases.
  - Observed evidence from earlier session runs: **11/11 passed** via `backend\.venv\Scripts\python.exe -m pytest -v`. Also verified live against real GNews API & MongoDB Atlas (ping, collections, indexes, persistence across `uvicorn` restart).
  - **Gaps in tests:** No dedicated unit tests for `_fetch_gnews` 60s TTL cache hit/miss or `1.15s` throttle lock; no frontend component/unit/E2E test suite (only `tsc -b && vite build` typecheck/build verification); automated Chrome browser subagent could not attach because host Chrome lacked remote debugging (`DevToolsActivePort`).
- **Code Quality & Duplication:**
  - Good type annotations (`from __future__ import annotations`, Pydantic v2, strict TypeScript).
  - **Minor duplication:** `normalize_gnews_article` and `normalize_newsapi_article` in `news_provider.py` share ~80% identical logic (only `image` vs `urlToImage` and `"[Removed]"` differ).
  - **Zero logging:** No `logging` module usage anywhere in `backend/app/`.
  - **Unused code:** `AllowedCategory` in `models.py:4` is unused; `GET /api/news/{article_id}` in `news.py` is unused by the frontend.

---

## 16. Identified Bugs and Limitations

1. **Unbounded `_feed_cache` Dictionary (`news_provider.py:236`):** Expired entries are never purged, causing slow memory growth over long uptimes with varied discovery queries.
2. **NewsAPI Parity Gap (`news_provider.py:315-354`):** `_fetch_newsapi` lacks the 60s TTL cache and throttling lock present in `_fetch_gnews`.
3. **Summarize Fallback Bypasses Sanitization (`news.py:72-93`):** Constructs an un-sanitized `Article` from `SummarizeRequest` and writes it into `article_cache` with a dummy `https://example.com` URL.
4. **`App.tsx` Monolithic State (526 lines):** All feed, discovery, bookmarks, history, summaries, modal, and toast state live in one component (harder to test in isolation, though clean functionally).
5. **Truncated External Content:** GNews/NewsAPI free plans cut off full article bodies; `summarizer.py` and `chat_service.py` can only analyze the headline + description + truncated snippet unless full article text scraping/fetching is added later.
6. **Discovery Results Lack Pagination in UI:** `DiscoverChat.tsx` / `App.tsx` only load page 1 of `POST /api/chat/discover`.
7. **Simulated AI Limitations:** Extractive sentence scoring and keyword heuristics cannot handle paraphrasing, multi-hop reasoning, or semantic similarity (which is why moving AI/RAG to Sentence Transformers + ChromaDB + Gemini is planned).

---

## 17. FastAPI-to-Express Migration Mapping

| Existing FastAPI Module | Existing Responsibility | Proposed Express.js Module | Migration Complexity | Dependencies |
| --- | --- | --- | --- | --- |
| `backend/app/main.py` | App init, CORS, `/api/health`, global error handler, router mount | `src/app.ts` / `src/server.ts` | **Low** | `express`, `cors`, `helmet` |
| `backend/app/config.py` | Load & validate `.env` settings | `src/config/env.ts` | **Low** | `dotenv`, `zod` |
| `backend/app/models.py` | Request/response schemas & validation | `src/validators/*.schema.ts` & `src/types/` | **Low–Medium** | `zod` (or `joi`) + TypeScript interfaces |
| `backend/app/database.py` | MongoDB Atlas client, indexes, health ping | `src/config/db.ts` | **Low** | `mongodb` (official driver) or `mongoose` |
| `backend/app/routers/news.py` | `/api/news`, `/api/news/:id`, `/api/news/:id/summarize` (proxy to AI) | `src/routes/news.routes.ts` + `news.controller.ts` | **Low–Medium** | `express.Router`, `zod` middleware |
| `backend/app/routers/user_data.py` | `/api/bookmarks`, `/api/history` CRUD | `src/routes/bookmarks.routes.ts`, `history.routes.ts` + controllers | **Low** | `express.Router`, `authMiddleware` |
| `backend/app/routers/chat.py` | `/api/chat/article`, `/api/chat/discover` | `src/routes/chat.routes.ts` (proxies AI calls to Python FastAPI AI service) | **Medium** | `axios` or native `fetch` |
| `backend/app/services/news_provider.py` | GNews/NewsAPI calls, normalization, dedup, feed cache, spacing | `src/services/newsProvider.service.ts` + `src/utils/cache.ts` | **Medium** | `axios`/`fetch`, `crypto` (SHA-256), `lru-cache`, `p-limit`/mutex |
| `backend/app/services/article_resolver.py` | Cache → MongoDB → sanitized fallback lookup | `src/services/articleResolver.service.ts` | **Low** | `lru-cache`, MongoDB driver, `sanitize-html`/regex |
| *(New)* | JWT login/register, password hashing, `authMiddleware` | `src/routes/auth.routes.ts`, `src/middleware/auth.middleware.ts` | **Medium** | `jsonwebtoken`, `bcryptjs` |
| `backend/app/services/summarizer.py` | 3-bullet article summarization | **KEEP IN PYTHON AI SERVICE** (`ai_service/app/services/summarizer.py`) | **Low (Reuse/Upgrade)** | FastAPI, Gemini API (with extractive fallback) |
| `backend/app/services/chat_service.py` | Ask This Article + Discovery NL parser | **KEEP IN PYTHON AI SERVICE** (`ai_service/app/services/rag.py`, `discovery.py`) | **Medium–High (Redesign to RAG)** | FastAPI, `sentence-transformers`, `chromadb`, `google-genai` |
| `backend/tests/test_api.py` | API integration tests | `tests/*.test.ts` (Express) + `ai_service/tests/` (Python) | **Medium** | `vitest`/`jest` + `supertest` + `mongodb-memory-server` |

### Summary of Module Disposition
- **Move directly to Express.js (preserve contracts):** `config`, `database`, `news_provider` (normalization, dedup, GNews/NewsAPI, caching, throttling), `article_resolver`, `bookmarks` CRUD, `history` CRUD, `/api/health`.
- **Add new in Express.js:** `users` MongoDB collection, `/api/auth/register`, `/api/auth/login`, `/api/auth/me`, JWT auth middleware (replacing static `DEMO_USER_ID`), and inbound rate limiting (`express-rate-limit`).
- **Keep & upgrade in Python FastAPI AI Service:** `summarizer.py` and `chat_service.py` (upgraded from rule-based heuristics to **Sentence Transformers + ChromaDB + Google Gemini API**).
- **Important Gateway Pattern:** Keep `POST /api/news/:id/summarize`, `POST /api/chat/article`, and `POST /api/chat/discover` exposed by Express so the React frontend still talks to **one backend origin** (`Express`), while Express validates JWTs, resolves/fetches article context, and calls the internal Python AI service.

---

## 18. Future Hybrid Backend Architecture

```text
┌─────────────────────────────┐
│   React + Vite Frontend     │
│  (Auth token + News UI)     │
└──────────────┬──────────────┘
               │ HTTPS / JSON (JWT Bearer)
               ▼
┌──────────────────────────────────────────────────────────┐
│           Node.js + Express.js Main Backend              │
│  - JWT Auth & RBAC Middleware                            │
│  - Inbound Rate Limiting & Zod Request Validation        │
│  - News Aggregation Proxy (GNews/NewsAPI + Cache)        │
│  - Bookmarks & Reading History (MongoDB Atlas)           │
│  - AI Gateway (forwards summarize / chat / discover)     │
└───────┬──────────────────────────┬───────────────────────┘
        │                          │ Internal HTTP (Service Token)
        ▼                          ▼
┌───────────────────┐    ┌─────────────────────────────────┐
│   MongoDB Atlas   │    │  Python + FastAPI AI Service    │
│  - users          │    │  - Sentence Transformers        │
│  - bookmarks      │    │  - ChromaDB (Vector Store)      │
│  - reading_history│    │  - Google Gemini API (LLM)      │
└───────────────────┘    │  - RAG Q&A, 3-Bullet Summary,   │
                         │    Semantic Discovery           │
                         └─────────────────────────────────┘
```

---

## 19. Migration Risks and Recommendations

1. **Breaking Frontend Response Contracts**
   - *Risk:* Changing `detail` error key (e.g., Express returning `{ message }` instead of `{ detail }`) or renaming fields (`alreadyExists`, `entry`, `bookmark`, `bullets`) will break `client.ts` and `App.tsx`.
   - *Recommendation:* Keep the exact existing JSON shapes and `{ detail: "..." }` error convention in Express until frontend updates are intentionally rolled out.
2. **Duplicate Article IDs Across Stacks**
   - *Risk:* Changing how `article.id` is generated in Node.js would orphan existing `bookmarks` and `reading_history` records in MongoDB Atlas.
   - *Recommendation:* Replicate `_build_article_id` identically in Node.js: `crypto.createHash("sha256").update(seed, "utf8").digest("hex").slice(0, 16)` where `seed = url.trim().toLowerCase()`.
3. **MongoDB Index Compatibility**
   - *Risk:* Switching `userId` from `"demo-user-01"` to real MongoDB `ObjectId` / JWT user IDs is fine, as the compound unique index `(userId, articleId)` already supports multi-user isolation!
   - *Recommendation:* Keep the exact index names (`uniq_user_bookmark`, `user_bookmarks_recent`, `uniq_user_history`, `user_history_recent`) in Express.
4. **GNews 1-req/sec Rate Limit in Node.js**
   - *Risk:* Dropping the `1.15s` request queue + 60s TTL cache during migration will re-introduce `429` errors under React `<StrictMode>` or rapid category switching.
   - *Recommendation:* Port the bounded TTL cache (`lru-cache`) and serialized request spacing queue directly into Express `newsProvider.service.ts`.
5. **Inter-Service Timeout & Fallback Between Express and Python AI**
   - *Risk:* Gemini / Sentence Transformer calls can be slow or fail if ChromaDB/API is cold.
   - *Recommendation:* Set explicit timeouts on Express → Python AI calls, secure the Python service with an internal shared secret header (not directly exposed to browsers), and optionally retain the deterministic Python extractive summarizer as a graceful fallback if Gemini quota is hit.

---

## 20. Final Audit Conclusion

The existing PulseWire FastAPI backend is **cleanly modularized, well-typed, and test-covered (11/11 pytest tests)**, with clear separation between HTTP routers, business services, Pydantic schemas, and MongoDB persistence. All core P0/P1 features are implemented and verified, while production-grade hardening (**JWT authentication**, **inbound rate limiting**, **structured logging**, and **true LLM/RAG intelligence**) was intentionally deferred during the 90-minute build.

Because business logic, normalization, persistence, and simulated AI are already isolated into distinct service modules (`news_provider.py`, `article_resolver.py`, `database.py` vs. `summarizer.py`, `chat_service.py`), **PulseWire is in an ideal state for a zero-breakage incremental migration** to **Node.js/Express** (main API + MongoDB + JWT) paired with **Python/FastAPI** (Sentence Transformers + ChromaDB + Gemini RAG).

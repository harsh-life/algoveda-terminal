# How the Bloomberg Terminal works, and what the open-source copies actually do

Research date: 28 December 2026.

## Bottom line

1. **The Terminal's strength is data and workflow, not screens.** The open-source projects can copy the command line and panels. None of them can copy the licensed data.
2. **Best one to study: Gloomberb** (MIT, TypeScript). The app is open, but its data comes from a paid hosted service unless you plug in your own.
3. **Do not trust panel counts.** At least one large clone shows invented or stand-in figures under specialist headings.
4. **OpenBB, the best-known project, lost its company in August 2026.** Its code is now Apache-2.0 and its repo ships far fewer data sources.
5. **For you:** `marketpulse` already holds enough data for a small, honest India-focused terminal. Fix how it measures accuracy first.

## How this was studied

- Public documentation and web search for Bloomberg itself. No Bloomberg software was decompiled or inspected.
- Shallow clones of the repositories, read as source. **Nothing was run**, so speed and reliability claims are untested.
- Depth differs by repo and is marked in the table below.
- Bloomberg's own web pages refused automated fetching, so points cited to them come from search excerpts.

## 1. The Bloomberg Terminal

### Interaction model

| Idea | How it works |
|---|---|
| Command line | `<security> <yellow key> <function> GO`, for example `VOD LN Equity HP GO` |
| Yellow keys | Sector keys that say what kind of security you mean: F2 Govt, F8 Equity, F10 Index, and others |
| Mnemonics | Short function codes: `DES` (description), `GP` (price graph), `HP` (price history), `CN` (company news) |
| Panels | Typically four windows, each with its own command line |
| Menu key | Goes back, or lists related functions |
| Launchpad | A desktop of small always-on components. Bloomberg has described clients running about 200 on 8 screens |
| Chat | Instant Bloomberg runs inside Launchpad |

Sources: [Wikipedia](https://en.wikipedia.org/wiki/Bloomberg_Terminal), [Bloomberg engineering profile](https://www.bloomberg.com/company/stories/reflecting-20-years-bloomberg-engineering-paul-williams-head-application-frameworks/).

The design lesson: every function is reached the same way, and the security you loaded carries into the next function. Bloomberg's UX team describes the aim as [hiding complexity rather than removing it](https://www.bloomberg.com/company/stories/how-bloomberg-terminal-ux-designers-conceal-complexity), because even moving a button disrupts users.

### Engineering

- Client and server. The server code was mostly Fortran and C, later moving toward C++ and JavaScript. A user's consecutive requests can be served by different server processes ([Wikipedia](https://en.wikipedia.org/wiki/Bloomberg_Terminal)).
- The screen layer is a Chromium-based browser stack with JavaScript applications ([Bloomberg JS blog](https://bloomberg.github.io/js-blog/about/)). A component called "Datalayer" feeds real-time data into the UI.
- Programs reach the data through BLPAPI, which talks to the local Terminal and is tied to the user's entitlement. Firm-wide feeds are separate products (B-PIPE, Server API).
- Related open-source code from Bloomberg: [BlazingMQ](https://github.com/bloomberg/blazingmq) (message queue) and [Comdb2](https://github.com/bloomberg/comdb2) (database). I did not read either, and found no primary source showing how they connect to Terminal market data.

**Not established:** the internal market data path, conflation rules and latency. Public sources are too thin to reconstruct them.

## 2. The open-source projects

| Project | Stack | Licence | What it is | Read depth |
|---|---|---|---|---|
| [Gloomberb](https://github.com/gloom-sh/gloomberb) | TypeScript, Bun, React | MIT | Terminal, desktop and web from one codebase | Core code and docs |
| [OpenBB](https://github.com/OpenBB-finance/OpenBB) | Python | Apache-2.0 | Data layer, not a screen UI | Core classes, provider list |
| [Fincept Terminal](https://github.com/Fincept-Corporation/FinceptTerminal) | C++20, Qt6, Python | AGPL-3.0 | Native desktop workstation | Architecture docs, data hub headers |
| [World Monitor](https://github.com/koala73/worldmonitor) | TypeScript, Redis | AGPL-3.0 | Global events and markets dashboard | Architecture doc |
| [Ghostfolio](https://github.com/ghostfolio/ghostfolio) | NestJS, Angular, Prisma | AGPL-3.0 | Portfolio tracker | Data provider interface |
| [Neuberg](https://github.com/KoNananachan/Neuberg) | React, Express | BSL 1.1, no commercial use | Web dashboard, "516 panels" | Route files, spot checks |
| [Terminal Zero](https://github.com/RitOnchain/terminal-zero) | Static page | MIT | Small page calling free APIs from the browser | README and layout only |
| [bloomberg-terminal-free](https://github.com/bloombergterminal-app/bloomberg-terminal-free) | Python, Textual | MIT | Toy | All of it, briefly |
| [OpenAlgo](https://github.com/marketcalls/openalgo) | Python | AGPL-3.0 | One API across Indian brokers | README and layout only |

### Gloomberb: the closest copy of the Terminal

- **Function codes.** Over 100 mnemonics. Each pane declares a `prefix`, aliases and the kind of argument it takes (`src/types/plugin-pane-templates.ts`), so adding a function does not mean editing a central parser.
- **Reads other terminals' symbols.** `src/tickers/terminal-codes.ts` maps Bloomberg market codes and yellow keys, and Reuters codes, onto its own listings.
- **Data router.** Each source is a plugin with a priority. A source that has nothing returns a miss and the next one is asked (`docs/market-data-plugins.md`).
- **One frame clock for live prices.** Incoming ticks are batched: about 15 updates a second in the GUI, 4 in the terminal, slower if drawing gets expensive (`src/market-data/frame-scheduler.ts`). This is the best single idea to borrow.
- **Honesty rules.** Missing data shows as a dash, never zero. Delayed and stale data is labelled. Formulas are documented (`docs/research-data.md`).
- **The catch.** Market data, news, filings and AI answers come from the closed "Gloom Cloud". Free quotes are 15 minutes delayed (`docs/open-source.md`).

### OpenBB: the data layer pattern

- Every data source implements the same three steps: `transform_query`, `extract_data`, `transform_data` (`openbb_core/provider/abstract/fetcher.py`). One request shape works across sources.
- The company announced it was [winding down on 25 August 2026](https://openbb.co/blog/openbb-belongs-to-everyone/). Version 5 moved from AGPL to [Apache-2.0](https://docs.openbb.co/odp/python/faqs/license). A non-profit, OpenBQ, now stewards the code, and FINOS is to steward the Workspace UI.
- The repo's provider folder now holds mainly official and public sources (SEC, FRED, ECB, IMF, OECD, CFTC and similar). Yahoo Finance and FMP are no longer there.
- **Why it failed, per the founder:** no product-market fit in time, a refusal to sell data, and infrastructure being hard to sell. In hindsight they name surrounding data or going deeper into specific client workflows.

### Fincept: the in-app data hub

Screens never fetch directly. They subscribe to named topics such as `market:quote:<symbol>`, and the hub fetches once for all subscribers. Each topic has a policy (`src/datahub/TopicPolicy.h`): how long a value stays fresh, the minimum gap between requests, merging of fast updates, back-off after errors, and pausing for hidden windows.

The open edition is for personal and academic use in practice. AGPL requires you to publish your changes if you run a modified copy as a service, and a closed Enterprise edition is sold separately.

### World Monitor: scheduled jobs done properly

This matches how `marketpulse` works, at a larger scale:

- Scheduled scripts fetch, validate, then publish all at once under a lock.
- Every dataset records when it was fetched and how many rows it got.
- A health check flags each dataset as OK, STALE, WARN or EMPTY.
- Simultaneous requests for the same missing item share one upstream call.

### Warnings

**Neuberg** says every panel uses real Yahoo Finance data. In the four routes I read by hand:

| Panel | What the code returns |
|---|---|
| Dark pool | 38% of volume, and a "dark pool percent" of 38 plus a random number |
| CLO tranches | ETF prices used as stand-ins, with spreads typed into the code |
| Sovereign CDS | ETF prices, no CDS data |
| Swaption volatility | ETF prices and VIX, no swaption data |

Of 512 route files, 50 call `Math.random()`. A rough text search finds 74 with random or hard-coded market figures. That search can miss cases or over-count.

**bloomberg-terminal-free** advertises a local Llama 3 assistant. `modules/ai.py` returns one of five canned sentences at random. Do not use it.

### UI building blocks

| Library | Licence | Use |
|---|---|---|
| [Lightweight Charts](https://github.com/tradingview/lightweight-charts) | Apache-2.0, with a NOTICE file to carry | Price charts |
| [Dockview](https://github.com/mathuo/dockview) | MIT | Draggable panels |
| [Perspective](https://github.com/perspective-dev/perspective) | Apache-2.0 | Large live tables |
| [AG Grid](https://github.com/ag-grid/ag-grid) | Community MIT, Enterprise paid | Screener tables |

## 3. Data and law in India

This is where a terminal project is most likely to get into trouble. It is a summary, not legal advice.

- **NSE data.** [NSE's policy](https://nsearchives.nseindia.com/web/sites/default/files/inline-files/NSE_Data_Sharing&Usage_Policy.pdf) bars redistributing market data, historical data included, without an agreement. Broker APIs are generally for your own use.
- **Yahoo Finance.** `marketpulse` uses an unofficial public endpoint. It can change or block you, and it gives no right to republish.
- **Publishing signals.** Recommending securities to the public for any consideration generally [needs SEBI research analyst registration](https://algotest.in/blog/research-analysts-demystified-what-your-finfluencer-needs-to-do-now-sebi/). I found nothing on how this applies to automated signals. The source is a commercial blog, so check the regulations.
- **Automated orders.** SEBI's retail algo framework has applied since 1 April 2026, including a [registered static IP for API orders](https://realip.in/blog/sebi-static-ip-rule-algo-trading). This matters only if `algobot` ever places real orders, which it does not today.

**The question to settle:** `marketpulse` feeds a dashboard, and a code comment mentions a "public/business track record display". If anyone outside your own business sees those signals or prices, get the two points above checked.

## 4. What this means for your code

> Update, later on 28 December 2026: the two projects were merged into one. `marketpulse/` is now `src/pulse/`, the accuracy fixes below (except survivorship and overlap) are made, and the terminal functions exist. The text below describes the code as it was before.

### Fix the accuracy measurement first

From reading `marketpulse/processing/backtest.ts`, not from running it:

- **Selection bias.** It tests only the current watchlist, which was partly chosen for today's price moves, against the past year. Test the whole universe, or the watchlist as it stood on each date.
- **Survivorship.** The universe is today's Nifty 500, so companies that dropped out are missing.
- **Mixed score.** Neutral calls (within 2%) and directional calls (beyond 1%) are added into one accuracy figure. The two-day persistence rule turns unconfirmed signals into neutral. The recorded rise from 41.7% to 45.3% may come from that shift rather than better prediction.
- **No baseline.** Report bullish, bearish and neutral separately, against "always neutral" and against the index.
- **Overlap.** Daily signals with 7-day outcomes share most of their window, so the sample is much smaller than it looks.

### Then build small

| Step | Borrowed from | Why |
|---|---|---|
| 1. Fix the measurement above | | Everything shown to a user depends on it |
| 2. One provider interface, with source and as-of time on every row | OpenBB, Gloomberb, Ghostfolio | Lets you replace Yahoo with a licensed or broker feed |
| 3. Freshness and row counts per job | World Monitor | A silently half-failed run becomes visible |
| 4. A command bar with `DES`, `GP`, `CN`, `MOST`, `EQS` and a divergence screen | Bloomberg, Gloomberb | Your database already holds prices, news, fundamentals, movers and divergence flags |
| 5. Charts, then draggable panels | Lightweight Charts, Dockview | Add once the functions are useful |
| 6. Live prices, only if needed | Gloomberb frame clock, OpenAlgo | Needs a broker feed and its terms |

**Skip for now:** hundreds of panels, a native desktop app, AI agents and real order placement.

**Where you could differ:** India-first coverage with a published, honestly measured track record. I saw no project here built around that, though I did not search the field exhaustively.

### Reuse rules

- Code can be reused from MIT and Apache-2.0 projects, keeping their notices.
- Read AGPL projects for ideas. Do not copy their code into a hosted product unless you will publish your source.
- Do not use Neuberg commercially.
- Copy interaction ideas, not Bloomberg's name or branding.

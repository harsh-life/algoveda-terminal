The lessons of the Learn page and the LEARN function. One lesson starts with "=== id | level | part | title".
Each field is one line: what, how, example, up, down, found, mistake, see (commands split by ;), q, a.
"found" holds only what our own tests measured (research_py/quant/lesson_study.py and news_study.py, 30 Dec 2026).

=== share | 1 Basics | How markets work | What a share is
what: A share is a small piece of ownership in a company. Own 100 of its 10,00,000 shares and you own 0.01% of it.
how: You gain in two ways: the price rises, or the company pays you part of its profit as a dividend. You lose if the price falls, and in the worst case the whole amount.
example: You buy 10 shares at Rs 200 (Rs 2,000). Price goes to Rs 230 and a Rs 4 dividend is paid. Gain: 10 x 30 + 10 x 4 = Rs 340.
mistake: Thinking a Rs 20 share is cheaper than a Rs 2,000 share. What matters is the value of the whole company against what it earns.
see: TCS DES ; TCS FA
q: Is a share at Rs 15 cheap?
a: The price alone cannot tell. Compare the company's total value with its profit and assets.

=== exchange | 1 Basics | How markets work | Exchanges, indices and who runs the market
what: Shares trade on two main exchanges, NSE and BSE. SEBI is the regulator. An index such as Nifty 50 or Sensex is the combined movement of a set of large companies.
how: Indices weight companies by size, so the few largest move them most. Nifty Midcap and Smallcap track smaller companies, which swing more.
example: If one company is a tenth of the index and rises 5% while the rest are flat, the index rises 0.5%.
mistake: Reading "Nifty is up" as "my shares are up". Most shares can fall on a day the index rises.
see: MON ; WEI ; SEC
q: The Nifty is up 1% and your small company is down 3%. Is something wrong with the data?
a: No. The index is a few large companies; yours moves on its own.

=== accounts-needed | 1 Basics | How markets work | Demat account, broker and settlement
what: A broker takes your orders. A demat account holds the shares. Settlement is when shares and money actually change hands.
how: India settles most trades one working day later (T+1). Sell today and the money is free to withdraw after settlement.
example: Buy on Monday, the shares are in your demat account on Tuesday.
mistake: Leaving passwords or one time codes with anyone who offers to trade for you. No genuine adviser needs them.
see: LEARN costs
q: What does T+1 mean?
a: Delivery and payment finish one working day after the trade.

=== hours | 1 Basics | How markets work | Market hours and the opening auction
what: The NSE share market runs 9:15 am to 3:30 pm on working days, after a short opening auction from 9:00.
how: In the auction, orders are collected and one opening price is chosen where the most shares can trade. The price can jump from the previous close because of news overnight.
example: A share closes at Rs 100, wins a large order in the evening, and opens at Rs 106 because buyers at 9:00 outbid sellers.
found: The middle liquid share gained +0.31% / +0.18% from close to next open and lost -0.45% / -0.38% from open to close.
mistake: Placing a market order in the first minutes, when prices swing most.
see: MON ; FCST ; TCS Q
q: Can you know the opening price before 9:00?
a: No. It is decided in the auction; before that you can only estimate it.

=== orders | 1 Basics | How markets work | Market, limit and stop orders
what: A market order trades now at whatever price is there. A limit order trades only at your price or better. A stop order waits and acts when a price is reached.
how: Limit orders protect the price but may not fill. Market orders fill but may cost more than the screen showed. A stop loss limits damage but can be skipped by a gap.
example: Price Rs 500. A buy limit at Rs 495 fills only if the price comes down to it. A stop at Rs 475 sells if the price falls there.
mistake: Believing a stop loss guarantees your exit price. If the share opens at Rs 440, you get about Rs 440.
see: TCS Q ; TCS SIZE 500000
q: You want to buy only at Rs 98 or lower. Which order?
a: A buy limit order at Rs 98.

=== book | 1 Basics | How markets work | Bid, ask, spread and depth
what: The bid is the best price a buyer offers, the ask the best price a seller wants. The gap is the spread. Depth is how many shares wait at each price.
how: A wide spread or thin depth means you pay more to get in and out. This cost is called slippage or impact cost.
example: Bid 99, ask 101: buying and selling at once loses 2 rupees, or 2%, before the price moves at all.
mistake: Buying a thin share in size and moving the price against yourself.
see: TCS Q ; TCS DES
q: Which costs more to trade, a spread of 0.05% or 2%?
a: The 2% spread, forty times more.

=== costs | 1 Basics | How markets work | Charges and tax
what: Every trade pays brokerage, securities transaction tax, exchange fees, stamp duty and GST. Profits are taxed.
how: As a rule of thumb a buy and sell of delivery shares costs about 0.3% with slippage. Gains held under a year are taxed at a higher rate than gains held longer. Check current rates with your broker or a tax adviser.
example: A strategy that earns 0.2% a trade and costs 0.3% loses money, however often it is right.
mistake: Judging a method by returns before costs. Frequent trading multiplies the charges.
see: TRACK
q: A method wins 0.25% per trade on average. Costs are 0.3%. Use it?
a: No.

=== price | 1 Basics | Reading a price | Price and the day's change
what: The last traded price, and how far it is from the previous close in per cent.
how: Change % = (price - previous close) / previous close x 100. Compare it with the market and the sector before reading meaning into it.
example: Previous close 400, price 388: change -3%.
up: A rise says buyers paid up today. Volume and delivery show who.
down: A fall matters most when the rest of the market did not fall.
mistake: Thinking a 50% fall is repaired by a 50% rise. It needs 100%.
see: TCS Q ; MOST
q: A share falls from 100 to 50. What rise brings it back?
a: 100%.

=== candles | 1 Basics | Reading a price | Open, high, low, close and candles
what: Each day has an opening price, a highest, a lowest and a closing price. A candle draws the four.
how: The body runs from open to close; the thin lines show the high and low. Close near the high means buyers had the last word; near the low, sellers.
example: Open 100, high 108, low 99, close 101: buyers pushed to 108 and lost almost all of it.
mistake: Trading on one candle pattern. Named patterns are weak on their own and we have not found one worth relying on.
see: TCS GP ; TCS HP
q: A long upper line with a close near the open says what?
a: Higher prices were offered and rejected that day.

=== volume | 1 Basics | Reading a price | Volume and volume spikes
what: How many shares changed hands. A spike is today's volume against the 20 day average.
how: Spike = today's volume / average of the last 20 days. 1x is normal, 5x is unusual.
example: Usual 2 lakh shares, today 12 lakh: a 6x spike.
up: Heavy volume on a rise draws attention, often too late.
down: Heavy volume on a fall means holders are getting out.
found: 5x volume with price up 3%+: -0.13 / -0.45 over 5 days. With price down 3%+: -1.36 / -0.94.
mistake: Treating a volume spike as a buy signal.
see: MOST ; TCS GP ; TCS LEARN
q: Volume is 6x and the price fell 5%. Buy the dip?
a: In our test such shares went on to lag.

=== delivery | 1 Basics | Reading a price | Delivery percentage
what: Of the shares traded, the share actually kept overnight. The rest were bought and sold the same day.
how: Delivery % = shares delivered / shares traded x 100. Read it with the price move.
example: 10 lakh traded, 1 lakh delivered: 10%. Ninety in a hundred shares were day trades.
up: High delivery means people paid to own it.
down: Low delivery means traders passing shares around; a rise on it is fragile.
found: Over 60%: +0.21 / +0.20. Under 20%: -0.54 / -0.76. A 5%+ rise on under 15% delivery: -1.6 / -1.4, on over 50%: +0.7 / +0.5.
mistake: Reading high volume as strong demand without looking at delivery.
see: DLV ; TCS DLV
q: Two shares rose 6%, one with 12% delivery and one with 60%. Which held better?
a: The one with 60%.

=== turnover | 1 Basics | Reading a price | Turnover, liquidity and company size
what: Turnover is rupees traded in a day. Market value (market cap) is price x all shares: large, mid or small company.
how: Liquidity decides whether you can get out near the price you see. Keep your order a very small part of the day's turnover.
example: Turnover Rs 50 lakh; your Rs 5 lakh order is a tenth of the day and will move the price.
up: Large turnover: easier to enter and leave.
down: Thin turnover: a few orders move the price, and pumps live here.
found: On its own turnover did not tell direction (within 0.15 of average).
mistake: Buying an illiquid share because it looks calm.
see: TCS DES ; TCS LEARN
q: Why prefer a liquid share if returns are similar?
a: Lower slippage and a way out when you need one.

=== actions | 1 Basics | How markets work | Dividends, bonus, split, rights and buyback
what: Company events that change what you hold or receive.
how: A split or bonus gives more shares at a proportionally lower price. A dividend pays cash and the price usually drops by about that amount on the ex date. A rights issue asks holders for money. A buyback returns money by buying shares.
example: 1:1 bonus: 100 shares at Rs 800 become 200 shares at about Rs 400. Same value.
found: Bonus or split filings were followed by -0.7 / -1.2 against all shares.
mistake: Reading the lower price after a split as a crash.
see: TCS CACT ; EVTS
q: What do you need to own a share by to get the dividend?
a: You must buy before the ex date.

=== circuit | 1 Basics | How markets work | Circuits and surveillance lists
what: A share may move only so far in a day (commonly 2, 5, 10 or 20%). Exchanges also put risky shares under extra surveillance (ASM, GSM) or trade for trade.
how: At the upper circuit there are buyers and no sellers; at the lower circuit sellers and no buyers. Trade for trade means every purchase must be delivered.
example: With a 5% limit, a share at 100 cannot go below 95 that day, and you may queue to sell without being filled.
up: Upper circuit closes were followed by +3.2 / +2.4, but you usually cannot buy there.
down: Lower circuit closes were followed by -4.2 / -3.8, and you may be stuck for days.
found: A share locked at the lower limit locked again the next day about one time in three.
mistake: Placing money in a share because it hits the upper circuit daily.
see: TCS Q ; TCS RISKY
q: Why is the upper circuit figure not free money?
a: Nobody is selling, so your order fills mostly when the run is over.

=== trend | 2 Charts | Trend and levels | Trend, support and resistance
what: An uptrend makes higher highs and higher lows; a downtrend the reverse. Support is a price where buying has appeared before, resistance where selling has.
how: Mark recent turning points on a one year chart. A level is a zone, not an exact number.
example: A share turned up three times near 250: that zone is support until it breaks.
mistake: Seeing lines everywhere. If you must squint, there is no level.
see: TCS GP
q: What is an uptrend?
a: Higher highs together with higher lows.

=== averages | 2 Charts | Trend and levels | Moving averages (50 and 200 day)
what: The average closing price over the last 50 or 200 sessions: direction without daily noise.
how: Add the last N closes and divide by N. An exponential average gives recent days more weight.
example: Closes 10, 12, 14 have a 3 day average of 12.
up: Price above both averages: trend up.
down: Price below the 200 day average: trend down.
found: Above the 200 day: +0.11 / +0.08. Below it: -0.22 / -0.10. Real but small.
mistake: Buying every time the price crosses the line. The edge is smaller than the cost.
see: TCS TA ; TCS GP ; EQS close > sma200
q: Is an average crossing enough to buy?
a: No. Use it as a filter.

=== year | 2 Charts | Trend and levels | 52 week high and low
what: Where the price sits in its own range for the past year.
how: From high % = (price / year high - 1) x 100.
example: High 500, price 300: 40% below the high.
up: Near the high: holders are in profit and the trend is intact.
down: Far below the high: looks cheap, has tended to stay weak.
found: Within 5% of the high: +0.31 / +0.36. 40% or more below: -0.33 / -0.02.
mistake: Buying because it is "half price" from last year.
see: TCS DES ; EQS fromhigh > -5
q: Which did better, near the high or 40% below?
a: Near the high, in both periods.

=== momentum | 2 Charts | Momentum and swings | Returns, momentum and relative strength
what: How far the price has come over a month or year, and whether it beats the market and its sector.
how: Return % = (price now / price then - 1) x 100. Relative strength = share return minus index return.
example: Share +30%, Nifty +10% over a year: 20 points stronger.
up: Up 100%+ in a year: +0.30 / +0.26 on average, with much larger swings.
down: Down 30%+ in a year: -0.30 / -0.20.
found: One month moves did not repeat reliably (+0.11 / -0.04 after a 20% rise).
mistake: Chasing last week's winner. When buying strong shares, the middle of the opening has been the dear moment: 2019-26, they opened about 0.3% up and lost about 0.2% by the close.
see: TCS DES ; TCS RV ; EQS r1y > 50
q: Does a strong month predict a strong week?
a: Not reliably.

=== rsi | 2 Charts | Momentum and swings | RSI
what: A 0 to 100 score of recent up moves against down moves, usually over 14 sessions.
how: RSI = 100 x average gain / (average gain + average loss).
example: Average gain 2, average loss 1: RSI = 67.
up: Over 70 is called overbought.
down: Under 30 is called oversold.
found: Over 70: +0.07 / +0.17. Under 30: -0.06 / +0.09. The textbook rules did not work.
mistake: Selling a strong share only because RSI is above 70.
see: TCS TA ; EQS rsi < 30
q: RSI is 25. Is a bounce due?
a: Our test found no dependable bounce.

=== macd | 2 Charts | Momentum and swings | MACD and crossovers
what: The 12 day exponential average minus the 26 day one, with a 9 day average of that difference called the signal line.
how: Above zero means the short average is above the long one. A cross of the signal line marks a change of pace.
example: 12 day 105, 26 day 100: MACD is +5.
mistake: Expecting it to lead. It is built from past prices and turns after the price does.
see: TCS TA ; TCS GP
q: What does MACD above zero say?
a: The recent average is above the longer one.

=== bands | 2 Charts | Momentum and swings | Bollinger bands and ATR
what: Bands sit two standard deviations around the 20 day average. ATR is the typical daily range in rupees.
how: Narrow bands mean a quiet spell. ATR is useful for stop distance: a stop inside one ATR gets hit by ordinary noise.
example: Price 200, ATR 6: a stop 3 rupees away will often trigger for no reason.
mistake: Reading a touch of the upper band as a sell signal. Strong shares ride it.
see: TCS TA
q: ATR is 8 rupees. Is a 2 rupee stop sensible?
a: No, a normal day would hit it.

=== patterns | 2 Charts | Trend and levels | Breakouts, gaps and chart patterns
what: A breakout is a move past a level; a gap is a jump between one close and the next open. Head and shoulders, double tops and flags are named shapes.
how: Check volume, delivery and the market before believing a breakout. Many fail and return.
example: Break above 300 on 3x volume with 55% delivery is better supported than on low delivery.
found: An opening 4%+ up was followed by +1.45 / +0.48; 4%+ down by -2.8 / -1.7.
mistake: Buying a big gap down as a bargain.
see: TCS GP ; TCS GIP ; TCS DLV
q: A share opens 6% down. Bargain?
a: On average such shares kept lagging.

=== statements | 3 Companies | The accounts | The three statements
what: Profit and loss (what was earned), balance sheet (what is owned and owed), cash flow (money that actually moved).
how: Sales - costs = profit. Assets = debts + shareholders' money. Cash from operations should roughly keep pace with profit over some years.
example: Profit Rs 50 crore but operating cash -20 crore: the sales may not have been paid for.
mistake: Reading only the profit line.
see: TCS FA ; TCS FA QTR
q: Which statement shows debt?
a: The balance sheet.

=== valuation | 3 Companies | The accounts | P/E, P/B, EV/EBITDA and dividend yield
what: Ways to compare price with what you get.
how: P/E = price / yearly earnings per share. P/B = price / book value per share. EV/EBITDA = (market value + debt - cash) / operating profit. Yield = dividend / price.
example: Price 300, earnings 15 a share: P/E 20.
up: A high ratio says much growth is expected.
down: A low ratio may be a bargain or a business in trouble.
mistake: Comparing P/E across unlike industries, or using a one off profit.
see: TCS RV ; VAL Nifty Bank ; TCS FA
q: P/E 5 while the sector is at 25. What next?
a: Find out why before calling it cheap: falling sales, debt, one off gain, governance.

=== quality | 3 Companies | The accounts | ROE, ROCE, margins, debt and growth
what: How well the company earns on the money in it.
how: ROE = profit / shareholders' money. ROCE = operating profit / (equity + debt). Margin = profit / sales. Debt to equity = borrowings / equity. Interest cover = operating profit / interest.
example: Profit 20 on equity 100: ROE 20%.
up: Steady high returns with low debt and growing sales.
down: Falling margins, rising debt, interest cover near 1.
mistake: Praising a high ROE that comes from heavy borrowing.
see: TCS FA
q: Interest cover is 1.1. Comfortable?
a: No. Almost all operating profit goes to interest.

=== redflags | 3 Companies | Warnings | Red flags and pump and dump
what: Signs of weak governance or a price pushed up to sell to others.
how: Watch for: auditor or director resignations, high promoter pledge, dilution again and again, profit without cash, steep rises with low delivery and no news, tips sent by message.
example: Up 200% in three months on thin volume with no filings, then lower circuits for two weeks.
mistake: Believing you will leave before the others.
found: Swings over 70% a year were followed by -0.69 / -0.76.
see: RISKY ; TCS RISKY ; TCS ANN
q: A stranger sends a "sure" small share. What do you do?
a: Do not buy. You are probably the exit for someone else.

=== news | 3 Companies | News and filings | Order wins and good news
what: A filing saying the company won work. What counts is what is new in it.
how: Check: was it announced before (lowest bidder), how much per year against yearly sales, is it the whole job or a part, and where the price already stands.
example: Lowest bidder announced in October; letter arrives in December for half the scope. The news was old and smaller, and the price fell.
up: New, large news on a share near its year high followed through best (+1.1 / +0.7).
down: Known news can fall on arrival.
found: All order filings: +0.3 / -0.4. After an earlier lowest-bidder notice: -0.2 / -1.0. Share 40% below its high: -1.7 / -0.5.
mistake: Buying at the open because the headline sounds big.
see: TCS ANN ; TCS CN ; ANN
q: What do you check first on an order win?
a: Whether it was known, its yearly size, and the price's position.

=== filings | 3 Companies | News and filings | Results, fund raising and other filings
what: Quarterly results, money raising, ratings, meetings and more, filed with the exchange.
how: Compare results with the same quarter last year and with what people expected. New shares spread profit over more owners.
example: Profit up 10% when 30% was expected can send the price down.
found: Fund raising: -0.8 / -1.0. Bonus or split: -0.7 / -1.2. Results days: -0.3 / -0.6.
mistake: Reading a headline and not the filing. Headlines and filings can give different figures.
see: TCS ANN ; RES ; EVTS
q: Good results, price falls. How?
a: The market expected better.

=== holders | 3 Companies | Ownership | Promoters, pledges, institutions, bulk and insider deals
what: Who owns the company and who is trading large amounts.
how: Promoters are the founders or controllers. A pledge is their shares given as security for a loan. Bulk and block deals are large trades that are published.
example: Half the promoter holding pledged: a sharp fall can make the lender sell and push it further.
up: Owners and institutions buying with their own money.
down: Rising pledge, promoters selling.
mistake: Copying a bulk deal. You do not know why they traded or when they will leave.
see: TCS SHP ; OWN ; DEALS ; TCS DEALS
q: Why does a pledge matter to you?
a: Forced selling can follow a fall.

=== daily | 4 Market analysis | Routine | Reading the market each day
what: A fixed order, so you do not start from the share you already like.
how: 1. World and overnight (WEI, FX, WN). 2. Breadth and VIX (MOOD). 3. FII and DII (FII, POI). 4. Sectors (SEC). 5. Only then the share (DES, TA, DLV, ANN).
example: World weak, 80% of shares falling, VIX up: a day for small size or none.
found: After days when 80% or more of shares rose or fell, the next 5 days were close to ordinary.
mistake: Turning one big day into a view about the week. Nor does a bad first hour: on days in 2024-26 when 80% of shares were down by 10:15, the rest of the day averaged about zero.
see: WEI ; MOOD ; FII ; SEC
q: Most shares fell today. Will they fall all week?
a: Our test found the next 5 days about ordinary.

=== breadth | 4 Market analysis | The whole market | Breadth and India VIX
what: Breadth is how many shares rose against fell. VIX is the swing the options market expects for the month ahead.
how: VIX is stated per year; divide by about 3.5 for a month and by 16 for a day.
example: VIX 16 means typical daily moves of about 1% in the Nifty.
up: Wide breadth means the rise is shared. A rising VIX means bigger expected moves, either way.
down: A rising index with most shares falling rests on a few names.
mistake: Reading VIX as a direction. It is a size.
see: MOOD ; MON
q: Nifty up, most shares down. What is happening?
a: A few large companies are holding it up.

=== sectors | 4 Market analysis | The whole market | Sectors and rotation
what: Industry groups: banks, IT, pharma, metals, autos and others. Money moves between them.
how: Compare each sector over a week, month and year. A share often follows its sector more than its own news.
example: A good IT company can fall on a day all IT shares fall on US worries.
mistake: Owning five shares from one sector and calling it diversified.
see: SEC ; TCS RV ; EQS sector ~ "health"
q: Why check the sector first?
a: It explains much of a share's move.

=== flows | 4 Market analysis | Money flows | FII, DII and futures positions
what: What foreign and Indian institutions bought and sold, and what they hold in index futures.
how: Look at several days, not one. The figures are published after the close.
example: Foreigners sold for ten days while Indian funds bought: large shares drift.
up: Buying adds support.
down: Heavy foreign selling weighs on large shares.
found: Not tested by us.
mistake: Selling tomorrow because FIIs sold today. The price has already moved for it.
see: FII ; POI ; FUT
q: What are FII and DII?
a: Foreign and domestic institutional investors.

=== macro | 4 Market analysis | The economy | Rates, inflation, growth and the rupee
what: The economy's numbers and central bank decisions that move all prices.
how: Higher interest rates make borrowing dear and future profits worth less today. Inflation pushes rates up. A weak rupee helps exporters and hurts importers.
example: The RBI raises the repo rate; rate sensitive shares such as lenders, property and autos react first.
up: Falling rates and steady growth support shares.
down: Rising rates and inflation press on them.
mistake: Trading the announcement. What was expected is already in the price.
see: ECO ; CBRT ; ECFC ; YC ; BOND ; FX
q: Who does a weaker rupee help?
a: Exporters, such as IT and pharma companies.

=== world | 4 Market analysis | The economy | World markets, crude, gold and GIFT Nifty
what: Conditions outside India that move it.
how: US markets close before India opens; GIFT Nifty trades while India is shut and hints at the open. India imports most of its oil.
example: Crude jumps 5%: airlines and paint makers feel it, oil producers gain.
up: A strong US night often lifts the open.
down: Oil spikes, wars and a US fall often weigh.
mistake: Expecting the whole day to follow the US. Much of it is in the opening price already.
see: WEI ; FX ; WN ; CRD ; COT ; PRED
q: When is overnight world news in the price?
a: Largely at the open.

=== calendar | 4 Market analysis | Routine | Events that move markets
what: Budget, RBI policy, results season, expiry days, index changes, elections, US Federal Reserve.
how: Know the date before you hold a position into it. Swings widen; direction is rarely known.
example: Holding a wild position through results day is a coin toss with a large coin.
mistake: Buying the day before results because "they will be good".
see: EVTS ; RES ; REG
q: What should size do before a big event?
a: Get smaller.

=== futures | 5 Advanced | Derivatives | Futures, basis and open interest
what: A contract to buy or sell later at a price agreed now, with only a margin paid up front.
how: Basis = futures price - share price. Open interest is contracts not yet closed. Gains and losses are settled daily, and leverage multiplies both.
example: Margin 20% means a 5% fall in the share is a 25% loss on your money.
up: Price up with open interest up: new buyers. Price up with open interest down: sellers buying back.
down: Price down with open interest up: new short sellers.
found: Not tested by us. SEBI has reported that about nine in ten individual traders in futures and options lose money.
mistake: Trading futures to recover a loss.
see: FUT ; TCS FUT
q: Price rises while open interest falls. What is likely?
a: Short sellers buying back.

=== options | 5 Advanced | Derivatives | Options: calls, puts, premium
what: A call is the right to buy at a set price (the strike), a put the right to sell, until expiry. The buyer pays a premium.
how: The buyer can lose the premium at most. The seller takes the premium and can lose far more.
example: Call with strike 100 bought for 4: at expiry with the share at 110 it is worth 10, a gain of 6; at 100 or below it is worth nothing.
mistake: Buying cheap far strikes because they are cheap. Most expire worthless.
see: NIFTY OMON ; TCS OMON
q: Most an option buyer can lose?
a: The premium paid.

=== greeks | 5 Advanced | Derivatives | Implied volatility and the greeks
what: Implied volatility is the swing the option price assumes. The greeks say how the price reacts.
how: Delta: change per rupee in the share. Gamma: how fast delta changes. Theta: value lost each day. Vega: change per point of volatility. Rho: change with interest rates.
example: Delta 0.4, share up 10 rupees: the call gains about 4, less a day's theta.
mistake: Being right on direction and still losing, because volatility fell or time ran out.
see: TCS OMON ; NIFTY OMON
q: Which greek is time decay?
a: Theta.

=== pcr | 5 Advanced | Derivatives | Put call ratio, max pain and option walls
what: PCR is puts outstanding against calls. Max pain is the price at which option holders together would get least at expiry.
how: Large open interest at a strike is often watched as a level.
example: PCR 1.3 means 13 puts open for every 10 calls.
found: Not tested by us. Treat these as descriptions, not forecasts.
mistake: Trading a PCR number as a rule.
see: NIFTY OMON
q: What does PCR compare?
a: Open puts against open calls.

=== size | 5 Advanced | Risk and money | Position size and stop loss
what: Decide the most you will lose first, then work out how many shares.
how: Shares = (capital x risk %) / (entry - stop). Risk 1% or less per idea.
example: Capital Rs 1,00,000, risk 1% = Rs 1,000, entry 200, stop 190: 100 shares.
up: Wider swings need a smaller position.
down: A stop does not protect against a lower circuit or a big gap.
mistake: Buying more of a loser to lower the average.
see: TCS SIZE 500000
q: Capital 1,00,000, risk 1%, stop 10 rupees away. Shares?
a: 100.

=== risk-measures | 5 Advanced | Risk and money | Volatility, beta, worst fall, Sharpe, Sortino, value at risk
what: Numbers that describe how bad it can get and whether the return paid for it.
how: Volatility: spread of returns per year. Beta: move against the Nifty. Worst fall: biggest drop from a high. Sharpe: extra return per unit of swing. Sortino: the same, counting only downward swings. Value at risk: a loss exceeded on, say, 1 day in 20.
example: Beta 1.5 with the Nifty down 2%: about 3% down is ordinary.
up: Sortino above 1 is good.
down: A deep worst fall is what you must be able to sit through.
found: Swings over 70% a year were followed by -0.69 / -0.76: more risk did not pay more.
mistake: Treating value at risk as the worst possible loss.
see: TCS DES ; TCS TA ; RISK TCS:50 INFY:20
q: Does Sharpe count upward swings as risk?
a: Yes. Sortino does not.

=== portfolio | 5 Advanced | Risk and money | Diversification, correlation and allocation
what: Holding things that do not all fall together.
how: Correlation runs from -1 to 1. Spread across sectors and asset types; keep money you need soon out of shares.
example: Ten bank shares are close to one position.
mistake: Counting the number of shares instead of how alike they are.
see: COMP TCS INFY WIPRO ; RISK TCS:50 INFY:20 ; MF parag parikh flexi
q: Two shares with correlation 0.9: much diversification?
a: Very little.

=== recovery | 5 Advanced | Risk and money | The arithmetic of losses and expectancy
what: Why small losses matter more than big wins.
how: Recovery needed = loss / (1 - loss). Expectancy = win rate x average win - loss rate x average loss - costs.
example: Win 60% of the time +1%, lose 40% of the time -2%: 0.6 - 0.8 = -0.2% a trade before costs.
mistake: Judging a method by how often it wins.
see: TRACK ; SCORE
q: A method wins 90% of trades. Is it profitable?
a: Unknown until you see the size of the losses and the costs.

=== kelly | 5 Advanced | Risk and money | How much to bet: Kelly and why to bet less
what: A formula for the stake that grows money fastest when you truly know the odds.
how: Fraction = win rate - (loss rate / (average win / average loss)). Real odds are uncertain, so use a quarter of it or less.
example: Win rate 55%, wins equal losses: 0.55 - 0.45 = 10% at full Kelly; use 2 to 3%.
mistake: Using full Kelly on numbers from a short backtest.
see: TCS SIZE 500000
q: Kelly is negative. Meaning?
a: There is no edge. Do not bet.

=== backtest | 5 Advanced | Testing ideas | Backtests and how they fool you
what: Running a rule on past data.
how: Keep a later period untouched; include costs and slippage; include companies that died; use only what was known at the time.
example: A rule tuned on 2021 to 2026 and reported on 2021 to 2026 will look good and then fail.
mistake: Trying many rules and keeping the best. Some win by luck.
see: SBIN BT supertrend ; TRACK ; STRAT
q: What is look ahead bias?
a: Using information that was not known on the day of the trade.

=== statistics | 5 Advanced | Testing ideas | Averages, medians, base rates and luck
what: The tools for telling a pattern from chance.
how: Compare with the base rate (all shares). The average can sit above the middle because a few large winners pull it. A t value under about 2 is easily luck. Check two separate periods.
example: "Shares rose 0.7% after X" means nothing if all shares rose 0.7% then.
found: The average share beat the middle share by about 0.5% over 5 days, which is why every figure here is measured against all shares.
mistake: Quoting a result from 40 cases.
see: SCORE ; TRACK
q: What must a signal be compared with?
a: What every share did at the same time.

=== models | 5 Advanced | Testing ideas | What the forecasting models can and cannot do
what: Programs trained on past data that rank shares.
how: They learn from earlier years and are scored on later ones. They rank better than they measure, and danger is easier to rank than gains.
example: Naming big risers several times better than chance can still lose money if those names are locked at the circuit.
found: Our fall warnings rank danger well. Our models for big rises named movers but did not make money after costs.
mistake: Treating a forecast percentage as a price target.
see: FCST ; JUMP ; TRACK ; RISKY
q: A model is right about direction 54% of the time. Is that enough?
a: Only if the gains beat the losses and the costs.

=== mind | 5 Advanced | Discipline | Behaviour, journal and a checklist before buying
what: Most large losses come from decisions, not from missing information.
how: Write before you buy: why, entry, stop, size, and what would prove you wrong. Review it monthly. Wait a day when excited.
example: "Bought on a tip, no stop, added twice" explains most journals' worst line.
mistake: Holding a loser to avoid admitting it, and selling winners quickly.
see: PORT ; TCS LEARN
q: When is the stop decided?
a: Before buying.

=== share-check | 4 Market analysis | Routine | Checking one share before buying
what: Six questions, each with its command.
how: Above the 200 day average? Delivery healthy? What was filed? On the risky list? Accounts sound? How many shares can you lose on safely?
example: TCS LEARN, TCS DLV, TCS ANN, TCS RISKY, TCS FA, TCS SIZE 500000.
up: One strong answer does not cancel a dangerous one.
down: Very high swings, very low delivery or a lower circuit are reasons to stay away.
mistake: Looking only for reasons to agree with yourself.
see: TCS LEARN ; TCS ANN ; TCS SIZE 500000
q: Good news, 12% delivery, 80% swings. Buy?
a: Both warnings were followed by weak returns. News does not remove them.

=== f-overall | 6 What we found | The big picture | Nothing predicts reliably
what: No method we tested says reliably what a given share will do next. Some rank shares a little better than chance, and danger is easier to rank than gains.
how: Every method was judged on years it had not learned from, with costs where stated.
example: Up or down over a week: right 51% of the time.
found: Buying on filings, holding overnight and candlestick patterns gave no usable edge after costs (README, 29 Dec 2026).
mistake: Believing a high accuracy figure without asking what it was measured on.
see: TRACK ; SCORE
q: Is 51% right enough to make money?
a: Not after costs.

=== f-traps | 6 What we found | The big picture | Fake profits we caught
what: Several tests looked very profitable because of mistakes in the data or in the rules.
how: Each was traced, removed and kept as an automatic test.
example: Upper circuit shares produced a fake +1.5% a day; unadjusted splits and bonuses a fake +1% a day; bad fund opening prices also misled.
found: A list of today's companies only also flatters results, because the failed ones are missing.
mistake: Trusting a backtest that looks too good.
see: TRACK
q: What should a huge backtest return make you do?
a: Look for the mistake first.

=== f-strategies | 6 What we found | Strategies | Momentum and mixed portfolios
what: Buying the strongest steady risers has worked in the past, mostly in small companies, with large falls on the way.
how: Tournament of strategies: chosen on years to 2022, shown for 2023 on, with costs and delisted shares.
example: Momentum from 2023: 31.0% a year with a 33% worst drop on every NSE share at 5 bps slippage, but 8.3% with a 36% drop for shares over Rs 10 crore a day at 30 bps. Nifty (price only): 9.1%.
found: A later check found the stock version earns 5% to 18% a year depending only on which day of the month it trades.
mistake: Expecting the best column. It depends on fills that are hardest in small shares.
see: PORT ; SIG trend_ensemble
q: Why do two tests of one strategy differ so much?
a: Universe, slippage and trading day change the result.

=== f-lowloss | 6 What we found | Strategies | The low loss mix
what: 30% momentum shares, 30% gold fund, 40% liquid fund.
how: Rs 30,000, delisted shares included, 30 bps slippage.
example: 2023-26: 9.2% a year, worst drop 10.2%. The same without any shares: 9.2% a year, worst drop 4.4%.
found: The share part added nothing from 2023 on, and gold rallied unusually hard.
mistake: Assuming gold will repeat that run.
see: PORT
q: What did shares add in 2023-26?
a: Extra risk and no extra return.

=== f-winrate | 6 What we found | Strategies | A high win rate can lose money
what: Selling every winner at +5% wins often and loses overall.
how: Backtest with costs.
example: Wins 85% of trades, loses 4% a year in 2020-22. Shares that will touch +5% were found 4 times in 10, but no exit rule made money.
found: The few large losses outweigh the many small wins.
mistake: Judging by how often you are right.
see: TRACK
q: 85% winners, is it good?
a: Not if the losers are large.

=== f-overnight | 6 What we found | Short term | Overnight gap and opening forecasts
what: Much of the movement sits between the close and the next open, and it is small against costs.
how: Forecasters tested on unseen days.
example: Online forecaster: +0.58% a day before costs, +0.23% after realistic costs. Its error on the gap size (1.04%) is no better than guessing zero (0.96%).
found: World markets predict the market-wide opening (correlation 0.41), not which share. A small slip in the opening price removes much of the edge.
mistake: Buying the picks at the open. From 2019 to 2026 the 15 best opened about +0.5% to +0.6% and then lost about 0.5% to 0.7% by the close.
see: FCST ; TRACK
q: What is the forecast good for?
a: Ranking and staying in cash, not exact size.

=== f-open | 6 What we found | Short term | Can the opening price be known?
what: No. It is set in the 9:00 auction.
how: GPU test with and without the true opening price; one live morning of forecasts.
example: With the exact opening price direction was right 57.4% of the time, 56.1% if off by 0.5%, against about 54% without it. On 30 Dec the dashboard's 15 picks opened 4 up, 4 flat, 7 down.
found: More history, similar shares and world markets did not improve accuracy.
mistake: Trading a forecast of the open as if it were the open.
see: FCST ; TCS Q
q: Why record the auction from 9:00?
a: To learn how close the early price is to the open.

=== f-falls | 6 What we found | Falls and risk | Who is likely to fall hard
what: A model can rank which shares are in most danger.
how: Trained on every NSE share since 2019, each year from earlier ones.
example: Falls of 15% within five days: 2.3% of all cases, 5.5% in the riskiest tenth. A next-day 8% fall: the 20 riskiest a day had it 9.1% to 10.2% of the time, about eight times the usual rate.
found: On 30 Dec, 16 of 23 heavy fallers were in the riskiest tenth. Most had no filing: the cause stayed unknown.
mistake: Treating a warning as a certain date.
see: RISKY ; TCS RISKY
q: Does a high rank mean it falls tomorrow?
a: No, only that it is more likely.

=== f-after | 6 What we found | Falls and risk | What followed big falls
what: It depends on how the share closed.
how: All NSE shares, 2019-26.
example: First day locked at the lower limit: next day -2.5% / -2.3%. Third locked day or later: 46% had another 15% fall within five days. An 8% fall with no filing and no lock: next day +2.1% / +1.5%.
found: Buying that bounce at the next open averaged a gain per trade but the typical day lost, and the last year lost. Not adopted.
mistake: Buying a locked share because it looks cheap.
see: TCS LEARN ; TCS ANN
q: Which fall is most dangerous?
a: One that locks at the lower limit.

=== f-rises | 6 What we found | Rises | Can tomorrow's big risers be named?
what: Yes better than chance, but not profitably.
how: Models trained 2021-26, each year from earlier ones.
example: The 20 likeliest closed 4%+ up 29% to 31% of the time against 6% for all. Only counting shares that could actually be bought: -0.15% / -0.10% a trade.
found: 36% of the named shares had closed stuck or at the high, which is where the apparent profit came from. No buy signal was adopted.
mistake: Counting profits on shares that had no sellers.
see: JUMP ; MOST
q: Why is a good hit rate not enough?
a: The hits are often shares you cannot buy, and costs remain.

=== f-news | 6 What we found | News | What news did and did not do
what: Much of the reaction to good news is at the open, before you can act, and known news can fall on arrival.
how: All NSE filings 2021-26, against all shares over 5 days.
example: Orders: +0.3 / -0.4. Near the year high: +1.1 / +0.7. After a lowest-bidder notice: -0.2 / -1.0. Fund raising: -0.8 / -1.0. Bonus or split: -0.7 / -1.2. Auditor resigned: -0.7 / -0.5 (only 159 cases).
found: Magellanic Cloud, 30 Dec 2026: the letter gave half the approved work, Rs 110 crore over five years, two months after the lowest-bidder notice. The share was falling as it arrived.
mistake: Buying a headline without reading what is new in it.
see: ANN ; TCS ANN
q: Which order news did best?
a: News on shares already near their year high.

=== f-patterns | 6 What we found | Price patterns | Trading patterns that held in both periods
what: A few readings pointed the same way in 2021-23 and 2024-26.
how: 5 days later against all shares.
example: Better: delivery over 60% (+0.2), near the year high (+0.3). Worse: swings over 70% a year (-0.7), delivery under 20% (-0.5 to -0.8), heavy volume falls (-1.4 / -0.9), rises on low delivery (-1.6 / -1.4), lower circuit (-4).
found: Most edges are near or under the 0.3% cost. Use them to avoid bad shares more than to pick winners.
mistake: Trading a 0.2% average as if it were certain.
see: TCS LEARN ; DLV
q: What are these best used for?
a: As filters for what to avoid.

=== f-intraday | 6 What we found | Short term | Limit order and day trading tests
what: Selling weak shares only if they open higher did better on past data than selling at any price.
how: Paper tests, no money.
example: Sell only if it opens 2%+ up: +1.76% a trade 2022-23, +1.20% 2024-26, about 27% of days lose, worst day -17%. A Rs 10,000 day trading test: about Rs 2,300 a year, worst day -Rs 199.
found: Settings were chosen on the same years, and whether your broker allows the short sale is not confirmed. The live record starts 31 Dec 2026.
mistake: Putting real money on a test that has not run live.
see: PORT
q: What must be true before trusting it?
a: A live record, and a broker that allows the trade.

=== f-rule | 6 What we found | The big picture | When a method may get real money
what: A fixed bar, decided in advance.
how: Six months of practice trading, ahead of the Nifty after charges, never more than 15% below its best.
example: A strategy that fails any one of the three stays on paper.
found: Past tests choose candidates; only the live record decides.
mistake: Lowering the bar after a good month.
see: SCORE ; PORT
q: How long must it be practised?
a: Six months.

=== f-avoid | 6 What we found | Falls and risk | The "avoid for now" tag
what: A tag on the tenth of shares a model expects to trail the typical share most over the next five days.
how: Trained on NSE shares since mid 2021, each year from earlier years.
example: Against the average share over 5 days, the tagged tenth did -0.70% (2022-23), -0.76% (2024-26) and -0.95% (last 60 days).
found: About 4 in 10 tagged shares still beat the middle share, so it is a lean, not a certainty.
mistake: Reading it as an order to sell. It is a reason not to buy just now.
see: TCS LEARN ; RISKY
q: Does the tag mean the share will fall?
a: No. It means the group has tended to do worse than others.

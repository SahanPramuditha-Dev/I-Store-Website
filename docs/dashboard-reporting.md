# Dashboard reporting

GET /dashboard accepts range=today, 7d, 30d or 12m. Add insights=true for operational breakdowns. The existing dashboard and report permissions apply. Figures use the active organisation and branch, LKR, and the organisation's business timezone (Asia/Colombo by default).

| Response | Meaning |
| --- | --- |
| daily_metrics | Seven local calendar days, oldest first. Sales and invoice gross profit are before refunds. AOV divides invoice total by invoice count. Items per sale counts inventory-linked units. Day-over-day KPI comparisons use yesterday's full day. |
| charts.revenue_overview | Invoice totals, profit, invoice counts and aligned prior-period totals/counts. The Today overlay uses the same elapsed hours yesterday. Future buckets are null. |
| daily_metrics.balance, pending | Current balances and open jobs, reconstructed backwards using recorded receipts and repair status events. Older imports without complete event history can give incomplete historical estimates. |
| reorder_priorities | Five lowest days of cover among products sold in the last 90 days. Cover is on hand divided by units sold per calendar day. |
| inventory_analysis | ABC ranks products by positive line revenue, assigning the threshold-crossing product to the preceding band. Category margin uses recorded line revenue and line cost. Sell-through divides inventory-linked units sold by units on non-cancelled goods receipts. |
| dead_stock_ages | Positive stock at recorded cost by days since last sale, falling back to product creation. This measures inactivity rather than lot age. |
| hourly_counts, payment_methods | Invoice count by local weekday/hour and payment amount by recorded tender, including split payments. |
| operations | Staff sales, first-time versus returning identified buyers, highest spend, unpaid balance by invoice age, completed repair turnaround, oldest overdue jobs, active warranty expiries and non-cancelled return requests by reason. Capability and return-view permissions govern the corresponding fields. |

## Local review

From backend, run the following against a dedicated development database. The script accepts only a file named dashboard-demo.sqlite and skips an already populated fixture.

    ../.venv/Scripts/python.exe seed_dashboard_demo.py dashboard-demo.sqlite

Use that SQLite file with the normal dev launcher and account setup. To reuse a configured development login, copy its local test database to dashboard-demo.sqlite before seeding. The fixture never runs during startup or release builds.

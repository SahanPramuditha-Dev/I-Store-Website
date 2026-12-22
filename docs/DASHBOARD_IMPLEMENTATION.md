# E Store dashboard implementation

1. Keep the home dashboard focused on shift status, today's metrics, actionable exceptions, and recent activity. Reuse the existing POS, returns, repair, inventory, and backup routes.
2. Build a responsive Recharts sales trend with Today, 7 days, 30 days, and 12 months. Show sales or invoice count with an optional comparison and an accessible data table.
3. Move category mix, product rankings, payment methods, peak hours, and dead stock into Reports. Reuse existing repair and inventory reports for deeper investigation.
4. Validate business-timezone bucketing, previous-period boundaries, branch scope, split payments, and role visibility. Check both themes and narrow viewports before rollout.

Keep sales before refunds explicitly labeled until returns, credits, and payment-ledger reconciliation have been validated. Show recorded paid refunds separately.

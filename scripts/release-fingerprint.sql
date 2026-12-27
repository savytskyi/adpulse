-- Keep exact NUMERIC scale, and preserve both the size and total of each ledger group.
BEGIN READ ONLY;
SELECT format('rows %s %s', table_name, (xpath('/row/n/text()',
  query_to_xml(format('SELECT count(*) AS n FROM public.%I', table_name), false, true, '')))[1])
FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE';
SELECT format('payments %s %s %s %s', provider, currency, count(*), sum(amount))
FROM public."PaymentRecord" GROUP BY provider, currency;
SELECT format('refunds %s %s %s %s', provider, currency, count(*), sum(amount))
FROM public."PaymentRefund" GROUP BY provider, currency;
COMMIT;

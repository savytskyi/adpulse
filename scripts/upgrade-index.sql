SELECT EXISTS (
  SELECT 1
  FROM pg_index i
  JOIN pg_class c ON c.oid = i.indexrelid
  JOIN pg_am am ON am.oid = c.relam
  WHERE i.indexrelid = to_regclass('public."ReportCampaignRow_reportRunId_idx"')
    AND i.indrelid = 'public."ReportCampaignRow"'::regclass
    AND i.indisvalid AND i.indisready AND NOT i.indisunique
    AND i.indnatts = 1 AND i.indpred IS NULL
    AND am.amname = 'btree'
    AND pg_get_indexdef(i.indexrelid, 1, false) = '"reportRunId"'
);

USE ewaylink_db;

ALTER TABLE pickups
  ADD COLUMN transport_details VARCHAR(255) NULL AFTER pickup_address;

ALTER TABLE qr_handovers
  MODIFY qr_token VARCHAR(255) NULL,
  ADD COLUMN qr_token_hash CHAR(64) NULL AFTER qr_token,
  ADD COLUMN qr_token_encrypted VARCHAR(512) NULL AFTER qr_token_hash,
  ADD COLUMN collector_id BIGINT UNSIGNED NULL AFTER lot_id,
  ADD COLUMN cluster_id BIGINT UNSIGNED NULL AFTER collector_id,
  ADD COLUMN expires_at TIMESTAMP NULL AFTER status,
  ADD CONSTRAINT fk_qr_handover_collector FOREIGN KEY (collector_id) REFERENCES users(id),
  ADD CONSTRAINT fk_qr_handover_cluster FOREIGN KEY (cluster_id) REFERENCES clusters(id),
  ADD UNIQUE KEY uq_qr_token_hash (qr_token_hash),
  ADD INDEX idx_qr_collector_pickup (collector_id,pickup_id),
  ADD INDEX idx_qr_cluster (cluster_id);

UPDATE qr_handovers q
JOIN pickups p ON p.id=q.pickup_id
JOIN waste_lots l ON l.id=q.lot_id
SET q.collector_id=l.collector_id,q.cluster_id=p.cluster_id
WHERE q.lot_id IS NOT NULL;

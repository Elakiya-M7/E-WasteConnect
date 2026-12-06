USE ewaylink_db;

ALTER TABLE qr_handovers
  ADD COLUMN lot_id BIGINT UNSIGNED NULL AFTER pickup_id,
  ADD CONSTRAINT fk_qr_handovers_lot FOREIGN KEY (lot_id) REFERENCES waste_lots(id),
  ADD UNIQUE KEY uq_pickup_lot_handover (pickup_id,lot_id);

UPDATE qr_handovers q
JOIN pickups p ON p.id=q.pickup_id
JOIN (
  SELECT cluster_id,MIN(lot_id) lot_id
  FROM cluster_members
  GROUP BY cluster_id
  HAVING COUNT(*)=1
) single_lot ON single_lot.cluster_id=p.cluster_id
SET q.lot_id=single_lot.lot_id
WHERE q.lot_id IS NULL;

ALTER TABLE weight_records
  ADD COLUMN lot_id BIGINT UNSIGNED NULL AFTER pickup_id,
  ADD COLUMN difference_kg DECIMAL(12,2) NULL,
  ADD COLUMN difference_percent DECIMAL(7,3) NULL,
  ADD COLUMN review_status ENUM('not_required','pending','approved','rejected') NOT NULL DEFAULT 'not_required',
  ADD COLUMN reviewed_by BIGINT UNSIGNED NULL,
  ADD COLUMN reviewed_at TIMESTAMP NULL,
  ADD COLUMN review_notes TEXT NULL,
  ADD CONSTRAINT fk_weight_records_lot FOREIGN KEY (lot_id) REFERENCES waste_lots(id),
  ADD CONSTRAINT fk_weight_records_reviewed_by FOREIGN KEY (reviewed_by) REFERENCES users(id),
  DROP INDEX uq_pickup_side,
  ADD UNIQUE KEY uq_pickup_lot_side (pickup_id,lot_id,side),
  ADD INDEX idx_weight_lot (lot_id);

UPDATE weight_records wr
JOIN pickups p ON p.id=wr.pickup_id
JOIN (
  SELECT cluster_id,MIN(lot_id) lot_id
  FROM cluster_members
  GROUP BY cluster_id
  HAVING COUNT(*)=1
) single_lot ON single_lot.cluster_id=p.cluster_id
SET wr.lot_id=single_lot.lot_id
WHERE wr.lot_id IS NULL;

ALTER TABLE transactions
  ADD COLUMN lot_id BIGINT UNSIGNED NULL AFTER pickup_id,
  ADD COLUMN transaction_reference VARCHAR(40) NULL AFTER id,
  ADD COLUMN approved_deduction_reason VARCHAR(500) NULL AFTER approved_deductions,
  ADD COLUMN price_confirmed_by BIGINT UNSIGNED NULL,
  ADD COLUMN price_confirmed_at TIMESTAMP NULL,
  ADD CONSTRAINT fk_transactions_lot FOREIGN KEY (lot_id) REFERENCES waste_lots(id),
  ADD CONSTRAINT fk_transactions_price_confirmed_by FOREIGN KEY (price_confirmed_by) REFERENCES users(id);

UPDATE transactions t
JOIN pickups p ON p.id=t.pickup_id
JOIN (
  SELECT cluster_id,MIN(lot_id) lot_id
  FROM cluster_members
  GROUP BY cluster_id
  HAVING COUNT(*)=1
) single_lot ON single_lot.cluster_id=p.cluster_id
SET t.lot_id=single_lot.lot_id
WHERE t.lot_id IS NULL;

UPDATE transactions
SET transaction_reference=CONCAT('EWL-',LPAD(id,12,'0'))
WHERE transaction_reference IS NULL;

ALTER TABLE transactions
  MODIFY transaction_reference VARCHAR(40) NOT NULL,
  DROP INDEX pickup_id,
  ADD UNIQUE KEY uq_transaction_pickup_lot (pickup_id,lot_id),
  ADD UNIQUE KEY uq_transaction_reference (transaction_reference),
  ADD INDEX idx_transaction_created (created_at),
  ADD INDEX idx_transaction_lot (lot_id);

CREATE TABLE transaction_price_history (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  transaction_id BIGINT UNSIGNED NOT NULL,
  version INT UNSIGNED NOT NULL,
  accepted_quantity_kg DECIMAL(12,2) NOT NULL,
  agreed_rate_per_kg DECIMAL(10,2) NOT NULL,
  gross_amount DECIMAL(12,2) NOT NULL,
  approved_deductions DECIMAL(12,2) NOT NULL DEFAULT 0,
  approved_deduction_reason VARCHAR(500),
  final_payable DECIMAL(12,2) NOT NULL,
  change_reason VARCHAR(500),
  confirmed_by BIGINT UNSIGNED NOT NULL,
  confirmed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (transaction_id) REFERENCES transactions(id),
  FOREIGN KEY (confirmed_by) REFERENCES users(id),
  UNIQUE KEY uq_transaction_price_version (transaction_id,version)
) ENGINE=InnoDB;

ALTER TABLE payments
  MODIFY status ENUM('Pending','Processing','Paid','Failed','Demo Confirmed') DEFAULT 'Pending',
  ADD COLUMN payment_method VARCHAR(50) NULL,
  ADD COLUMN demo_confirmed_by BIGINT UNSIGNED NULL,
  ADD COLUMN demo_confirmed_at TIMESTAMP NULL,
  ADD COLUMN confirmation_note VARCHAR(500) NULL,
  ADD CONSTRAINT fk_payments_demo_confirmed_by FOREIGN KEY (demo_confirmed_by) REFERENCES users(id),
  ADD INDEX idx_payment_status (status);

CREATE TABLE payment_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  payment_id BIGINT UNSIGNED NOT NULL,
  status ENUM('Pending','Processing','Paid','Failed','Demo Confirmed') NOT NULL,
  provider_reference VARCHAR(255),
  note VARCHAR(500),
  recorded_by BIGINT UNSIGNED NOT NULL,
  recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (payment_id) REFERENCES payments(id),
  FOREIGN KEY (recorded_by) REFERENCES users(id),
  INDEX idx_payment_event_history (payment_id,recorded_at)
) ENGINE=InnoDB;

USE ewaylink_db;

ALTER TABLE clusters
  ADD COLUMN reserved_recycler_profile_id BIGINT UNSIGNED NULL,
  ADD CONSTRAINT fk_clusters_reserved_recycler
    FOREIGN KEY (reserved_recycler_profile_id) REFERENCES recycler_profiles(id);

ALTER TABLE pickups
  ADD COLUMN discrepancy_percent DECIMAL(7,3) NULL,
  ADD COLUMN discrepancy_flag BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE recycler_offers
  MODIFY status ENUM('pending','accepted','rejected','expired','collector_confirmed','collector_declined','reassigned')
    NOT NULL DEFAULT 'pending';

CREATE TABLE IF NOT EXISTS offer_collector_confirmations (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  offer_id BIGINT UNSIGNED NOT NULL,
  collector_user_id BIGINT UNSIGNED NOT NULL,
  decision ENUM('confirmed','declined') NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_offer_collector (offer_id,collector_user_id),
  FOREIGN KEY (offer_id) REFERENCES recycler_offers(id) ON DELETE CASCADE,
  FOREIGN KEY (collector_user_id) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS fallback_decisions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  recycler_request_id BIGINT UNSIGNED NOT NULL,
  decision ENUM('deadline_reached','continue','close','alternative_offered','no_alternative') NOT NULL,
  available_qty_kg DECIMAL(12,2) NOT NULL DEFAULT 0,
  actor_user_id BIGINT UNSIGNED NULL,
  notes VARCHAR(500),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (recycler_request_id) REFERENCES recycler_requests(id) ON DELETE CASCADE,
  FOREIGN KEY (actor_user_id) REFERENCES users(id),
  INDEX idx_fallback_request_date (recycler_request_id,created_at)
) ENGINE=InnoDB;

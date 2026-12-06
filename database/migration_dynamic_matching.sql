USE ewaylink_db;

ALTER TABLE recycler_profiles
  MODIFY moq_kg DECIMAL(12,2) NULL;

ALTER TABLE recycler_offers
  ADD COLUMN recycler_request_id BIGINT UNSIGNED NULL AFTER cluster_id,
  ADD CONSTRAINT fk_recycler_offers_request
    FOREIGN KEY (recycler_request_id) REFERENCES recycler_requests(id) ON DELETE SET NULL,
  ADD INDEX idx_offer_request (recycler_request_id);

ALTER TABLE recycler_offers
  ADD INDEX idx_offer_recycler (recycler_profile_id),
  ADD INDEX idx_offer_cluster (cluster_id);
ALTER TABLE recycler_offers DROP INDEX uq_offer;
ALTER TABLE recycler_offers
  ADD UNIQUE KEY uq_offer (recycler_profile_id,cluster_id,recycler_request_id);

ALTER TABLE recycler_requests
  ADD INDEX idx_recycler_request_match (recycler_profile_id,material_id,quality_grade,fallback_status);

ALTER TABLE clusters
  ADD INDEX idx_cluster_match (material_id,quality_grade,status);

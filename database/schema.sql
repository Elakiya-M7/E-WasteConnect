CREATE DATABASE IF NOT EXISTS ewaylink_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE ewaylink_db;

CREATE TABLE users (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  email VARCHAR(180) NOT NULL UNIQUE,
  phone VARCHAR(20) UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('collector','recycler','admin') NOT NULL,
  status ENUM('active','suspended') NOT NULL DEFAULT 'active',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_users_role_status (role,status)
) ENGINE=InnoDB;

CREATE TABLE collector_profiles (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL UNIQUE,
  address VARCHAR(255),
  latitude DECIMAL(10,7),
  longitude DECIMAL(10,7),
  voice_language VARCHAR(20) DEFAULT 'ta-IN',
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE recycler_profiles (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL UNIQUE,
  business_name VARCHAR(180) NOT NULL,
  registration_number VARCHAR(100),
  address VARCHAR(255),
  latitude DECIMAL(10,7),
  longitude DECIMAL(10,7),
  moq_kg DECIMAL(12,2) NULL,
  pickup_available BOOLEAN DEFAULT TRUE,
  verification_status ENUM('pending','verified','rejected') DEFAULT 'pending',
  verification_notes TEXT,
  verified_by BIGINT UNSIGNED,
  verified_at TIMESTAMP NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (verified_by) REFERENCES users(id),
  INDEX idx_recycler_verification (verification_status)
) ENGINE=InnoDB;

CREATE TABLE recycler_documents (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  recycler_profile_id BIGINT UNSIGNED NOT NULL,
  document_type VARCHAR(80) NOT NULL,
  file_url VARCHAR(500) NOT NULL,
  public_id VARCHAR(255),
  review_status ENUM('pending','approved','rejected') DEFAULT 'pending',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (recycler_profile_id) REFERENCES recycler_profiles(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE materials (
  id SMALLINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL UNIQUE,
  category VARCHAR(80) NOT NULL,
  regulated BOOLEAN DEFAULT FALSE
) ENGINE=InnoDB;

CREATE TABLE recycler_materials (
  recycler_profile_id BIGINT UNSIGNED NOT NULL,
  material_id SMALLINT UNSIGNED NOT NULL,
  accepted_grade VARCHAR(80) NOT NULL DEFAULT 'mixed',
  indicative_rate DECIMAL(10,2) DEFAULT 0,
  PRIMARY KEY (recycler_profile_id, material_id, accepted_grade),
  FOREIGN KEY (recycler_profile_id) REFERENCES recycler_profiles(id) ON DELETE CASCADE,
  FOREIGN KEY (material_id) REFERENCES materials(id)
) ENGINE=InnoDB;

CREATE TABLE waste_lots (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  collector_id BIGINT UNSIGNED NOT NULL,
  material_id SMALLINT UNSIGNED NOT NULL,
  quality_grade VARCHAR(80) NOT NULL,
  estimated_weight_kg DECIMAL(12,2) NOT NULL,
  latitude DECIMAL(10,7) NOT NULL,
  longitude DECIMAL(10,7) NOT NULL,
  address VARCHAR(255),
  photo_url VARCHAR(500),
  photo_public_id VARCHAR(255),
  ai_suggested_category VARCHAR(80),
  status ENUM('available','clustered','reserved','picked_up','cancelled') DEFAULT 'available',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (collector_id) REFERENCES users(id),
  FOREIGN KEY (material_id) REFERENCES materials(id),
  INDEX idx_lot_match (material_id,quality_grade,status)
) ENGINE=InnoDB;

CREATE TABLE clusters (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  material_id SMALLINT UNSIGNED NOT NULL,
  quality_grade VARCHAR(80) NOT NULL,
  total_weight_kg DECIMAL(12,2) NOT NULL DEFAULT 0,
  latitude DECIMAL(10,7),
  longitude DECIMAL(10,7),
  radius_km DECIMAL(6,2) DEFAULT 3,
  status ENUM('forming','eligible','offered','reserved','accepted','fallback','completed','cancelled') DEFAULT 'forming',
  reserved_recycler_profile_id BIGINT UNSIGNED NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (material_id) REFERENCES materials(id),
  FOREIGN KEY (reserved_recycler_profile_id) REFERENCES recycler_profiles(id),
  INDEX idx_cluster_status (status)
) ENGINE=InnoDB;

CREATE TABLE cluster_members (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  cluster_id BIGINT UNSIGNED NOT NULL,
  lot_id BIGINT UNSIGNED NOT NULL UNIQUE,
  contribution_kg DECIMAL(12,2) NOT NULL,
  joined_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (cluster_id) REFERENCES clusters(id) ON DELETE CASCADE,
  FOREIGN KEY (lot_id) REFERENCES waste_lots(id)
) ENGINE=InnoDB;

CREATE TABLE recycler_requests (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  recycler_profile_id BIGINT UNSIGNED NOT NULL,
  cluster_id BIGINT UNSIGNED,
  material_id SMALLINT UNSIGNED NOT NULL,
  quality_grade VARCHAR(80) NOT NULL,
  requested_qty_kg DECIMAL(12,2) NOT NULL,
  available_qty_kg DECIMAL(12,2) NOT NULL DEFAULT 0,
  deadline_at TIMESTAMP NULL,
  fallback_status ENUM('waiting','fallback_pending','continued','closed','alternative_offered','accepted','cancelled') DEFAULT 'waiting',
  extension_deadline_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (recycler_profile_id) REFERENCES recycler_profiles(id),
  FOREIGN KEY (cluster_id) REFERENCES clusters(id),
  FOREIGN KEY (material_id) REFERENCES materials(id)
) ENGINE=InnoDB;

CREATE TABLE fallback_decisions (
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

CREATE TABLE recycler_offers (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  recycler_profile_id BIGINT UNSIGNED NOT NULL,
  cluster_id BIGINT UNSIGNED NOT NULL,
  recycler_request_id BIGINT UNSIGNED NULL,
  rate_per_kg DECIMAL(10,2) NOT NULL,
  terms TEXT,
  status ENUM('pending','accepted','rejected','expired','collector_confirmed','collector_declined','reassigned') DEFAULT 'pending',
  requested_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  responded_at TIMESTAMP NULL,
  FOREIGN KEY (recycler_profile_id) REFERENCES recycler_profiles(id),
  FOREIGN KEY (cluster_id) REFERENCES clusters(id),
  FOREIGN KEY (recycler_request_id) REFERENCES recycler_requests(id) ON DELETE SET NULL,
  UNIQUE KEY uq_offer (recycler_profile_id,cluster_id,recycler_request_id),
  INDEX idx_offer_request (recycler_request_id)
) ENGINE=InnoDB;

CREATE TABLE offer_collector_confirmations (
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

CREATE TABLE pickups (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  cluster_id BIGINT UNSIGNED NOT NULL,
  recycler_profile_id BIGINT UNSIGNED NOT NULL,
  scheduled_at TIMESTAMP NULL,
  status ENUM('scheduled','en_route','at_location','handed_over','verified','cancelled') DEFAULT 'scheduled',
  pickup_address VARCHAR(255),
  transport_details VARCHAR(255),
  discrepancy_percent DECIMAL(7,3) NULL,
  discrepancy_flag BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (cluster_id) REFERENCES clusters(id),
  FOREIGN KEY (recycler_profile_id) REFERENCES recycler_profiles(id)
) ENGINE=InnoDB;

CREATE TABLE qr_handovers (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  pickup_id BIGINT UNSIGNED NOT NULL,
  lot_id BIGINT UNSIGNED NULL,
  collector_id BIGINT UNSIGNED NULL,
  cluster_id BIGINT UNSIGNED NULL,
  qr_token VARCHAR(255) NULL,
  qr_token_hash CHAR(64) NULL,
  qr_token_encrypted VARCHAR(512) NULL,
  status ENUM('active','used','cancelled','expired') DEFAULT 'active',
  expires_at TIMESTAMP NULL,
  handover_at TIMESTAMP NULL,
  scanned_by BIGINT UNSIGNED,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_qr_token (qr_token),
  UNIQUE KEY uq_qr_token_hash (qr_token_hash),
  UNIQUE KEY uq_pickup_lot_handover (pickup_id,lot_id),
  INDEX idx_qr_collector_pickup (collector_id,pickup_id),
  INDEX idx_qr_cluster (cluster_id),
  FOREIGN KEY (pickup_id) REFERENCES pickups(id),
  FOREIGN KEY (lot_id) REFERENCES waste_lots(id),
  FOREIGN KEY (collector_id) REFERENCES users(id),
  FOREIGN KEY (cluster_id) REFERENCES clusters(id),
  FOREIGN KEY (scanned_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE weight_records (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  pickup_id BIGINT UNSIGNED NOT NULL,
  lot_id BIGINT UNSIGNED NULL,
  side ENUM('collector','recycler') NOT NULL,
  weight_kg DECIMAL(12,2) NOT NULL,
  evidence_url VARCHAR(500),
  evidence_public_id VARCHAR(255),
  recorded_by BIGINT UNSIGNED NOT NULL,
  recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  difference_kg DECIMAL(12,2) NULL,
  difference_percent DECIMAL(7,3) NULL,
  review_status ENUM('not_required','pending','approved','rejected') NOT NULL DEFAULT 'not_required',
  reviewed_by BIGINT UNSIGNED NULL,
  reviewed_at TIMESTAMP NULL,
  review_notes TEXT NULL,
  FOREIGN KEY (pickup_id) REFERENCES pickups(id),
  FOREIGN KEY (lot_id) REFERENCES waste_lots(id),
  FOREIGN KEY (recorded_by) REFERENCES users(id),
  FOREIGN KEY (reviewed_by) REFERENCES users(id),
  UNIQUE KEY uq_pickup_lot_side (pickup_id,lot_id,side),
  INDEX idx_weight_lot (lot_id)
) ENGINE=InnoDB;

CREATE TABLE transactions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  transaction_reference VARCHAR(40) NOT NULL UNIQUE,
  pickup_id BIGINT UNSIGNED NOT NULL,
  lot_id BIGINT UNSIGNED NULL,
  accepted_quantity_kg DECIMAL(12,2) NOT NULL,
  agreed_rate_per_kg DECIMAL(10,2) NOT NULL,
  gross_amount DECIMAL(12,2) NOT NULL,
  approved_deductions DECIMAL(12,2) DEFAULT 0,
  approved_deduction_reason VARCHAR(500),
  final_payable DECIMAL(12,2) NOT NULL,
  status ENUM('pending','confirmed','cancelled','disputed') DEFAULT 'pending',
  price_confirmed_by BIGINT UNSIGNED NULL,
  price_confirmed_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (pickup_id) REFERENCES pickups(id),
  FOREIGN KEY (lot_id) REFERENCES waste_lots(id),
  FOREIGN KEY (price_confirmed_by) REFERENCES users(id),
  UNIQUE KEY uq_transaction_pickup_lot (pickup_id,lot_id),
  INDEX idx_transaction_created (created_at),
  INDEX idx_transaction_lot (lot_id)
) ENGINE=InnoDB;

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

CREATE TABLE payments (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  transaction_id BIGINT UNSIGNED NOT NULL UNIQUE,
  amount DECIMAL(12,2) NOT NULL,
  status ENUM('Pending','Processing','Paid','Failed','Demo Confirmed','Demo Paid') DEFAULT 'Pending',
  provider VARCHAR(50) DEFAULT 'simulated',
  payment_method VARCHAR(50),
  provider_reference VARCHAR(255),
  paid_at TIMESTAMP NULL,
  demo_confirmed_by BIGINT UNSIGNED NULL,
  demo_confirmed_at TIMESTAMP NULL,
  confirmation_note VARCHAR(500),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (transaction_id) REFERENCES transactions(id),
  FOREIGN KEY (demo_confirmed_by) REFERENCES users(id),
  INDEX idx_payment_status (status)
) ENGINE=InnoDB;

CREATE TABLE payment_events (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  payment_id BIGINT UNSIGNED NOT NULL,
  status ENUM('Pending','Processing','Paid','Failed','Demo Confirmed','Demo Paid') NOT NULL,
  provider_reference VARCHAR(255),
  note VARCHAR(500),
  recorded_by BIGINT UNSIGNED NOT NULL,
  recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (payment_id) REFERENCES payments(id),
  FOREIGN KEY (recorded_by) REFERENCES users(id),
  INDEX idx_payment_event_history (payment_id,recorded_at)
) ENGINE=InnoDB;

CREATE TABLE disputes (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  transaction_id BIGINT UNSIGNED NOT NULL,
  raised_by BIGINT UNSIGNED NOT NULL,
  description TEXT NOT NULL,
  status ENUM('open','under_review','resolved','rejected') DEFAULT 'open',
  resolution_notes TEXT,
  resolved_by BIGINT UNSIGNED,
  resolved_at TIMESTAMP NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (transaction_id) REFERENCES transactions(id),
  FOREIGN KEY (raised_by) REFERENCES users(id),
  FOREIGN KEY (resolved_by) REFERENCES users(id),
  INDEX idx_dispute_status (status)
) ENGINE=InnoDB;

CREATE TABLE dispute_evidence (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  dispute_id BIGINT UNSIGNED NOT NULL,
  file_url VARCHAR(500) NOT NULL,
  public_id VARCHAR(255),
  description VARCHAR(255),
  uploaded_by BIGINT UNSIGNED NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (dispute_id) REFERENCES disputes(id) ON DELETE CASCADE,
  FOREIGN KEY (uploaded_by) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE notifications (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  title VARCHAR(160) NOT NULL,
  message VARCHAR(500) NOT NULL,
  type VARCHAR(50) DEFAULT 'info',
  is_read BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_notification_user (user_id,is_read)
) ENGINE=InnoDB;

CREATE TABLE location_records (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT UNSIGNED NOT NULL,
  latitude DECIMAL(10,7) NOT NULL,
  longitude DECIMAL(10,7) NOT NULL,
  label VARCHAR(180),
  source ENUM('browser','manual','address') DEFAULT 'browser',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE admin_actions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  admin_id BIGINT UNSIGNED NOT NULL,
  action_type VARCHAR(80) NOT NULL,
  target_type VARCHAR(80) NOT NULL,
  target_id BIGINT UNSIGNED,
  notes TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (admin_id) REFERENCES users(id)
) ENGINE=InnoDB;

INSERT INTO materials (name,category,regulated) VALUES
 ('Paper','Paper and cardboard',FALSE),
 ('Cardboard','Paper and cardboard',FALSE),
 ('PET Plastic','Plastic',FALSE),
 ('HDPE Plastic','Plastic',FALSE),
 ('Metal','Metals',FALSE),
 ('Glass','Glass',FALSE),
 ('E-waste','E-waste',TRUE),
 ('Battery','Other regulated',TRUE),
 ('Mixed Recyclables','Other',FALSE);

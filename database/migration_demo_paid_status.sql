USE ewaylink_db;

ALTER TABLE payments
  MODIFY status ENUM('Pending','Processing','Paid','Failed','Demo Confirmed','Demo Paid') DEFAULT 'Pending';

ALTER TABLE payment_events
  MODIFY status ENUM('Pending','Processing','Paid','Failed','Demo Confirmed','Demo Paid') NOT NULL;

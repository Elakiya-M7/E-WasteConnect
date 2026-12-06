USE ewaylink_db;

-- Password for all seeded accounts: Password123!
-- BCrypt hash is for Password123!
INSERT INTO users (name,email,phone,password_hash,role,status) VALUES
 ('Collector One','collector@ewaylink.local','9000000001','$2b$12$c8dZ.N61pfTn5Ll8kndkuOutG5zUrW.Xg5ndq1LkzppEMdE4Mgn9y','collector','active'),
 ('Recycler One','recycler@ewaylink.local','9000000002','$2b$12$c8dZ.N61pfTn5Ll8kndkuOutG5zUrW.Xg5ndq1LkzppEMdE4Mgn9y','recycler','active'),
 ('Administrator','admin@ewaylink.local','9000000003','$2b$12$c8dZ.N61pfTn5Ll8kndkuOutG5zUrW.Xg5ndq1LkzppEMdE4Mgn9y','admin','active');

INSERT INTO collector_profiles (user_id,address,latitude,longitude) VALUES
 (1,'Anna Nagar, Chennai',13.0850,80.2101);

INSERT INTO recycler_profiles (user_id,business_name,registration_number,address,latitude,longitude,moq_kg,pickup_available,verification_status)
 VALUES (2,'Green Cycle Works','TN-RCY-1001','Ambattur, Chennai',13.1181,80.1608,300,TRUE,'verified');

INSERT INTO recycler_materials (recycler_profile_id,material_id,accepted_grade,indicative_rate)
 VALUES (1,1,'clean',20.00),(1,2,'clean',14.00),(1,3,'sorted',18.00);

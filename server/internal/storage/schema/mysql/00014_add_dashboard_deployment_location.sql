-- +goose NO TRANSACTION
-- MySQL DDL commits implicitly. Restore the recovery point after interrupted DDL.
-- Protect data changes with a transaction and an error handler that rolls back.

-- +goose Up
ALTER TABLE owners ADD COLUMN deployment_location_mode varchar(16) NOT NULL DEFAULT 'auto';
ALTER TABLE owners ADD COLUMN deployment_latitude double;
ALTER TABLE owners ADD COLUMN deployment_longitude double;
ALTER TABLE owners ADD COLUMN deployment_country_code varchar(2) NOT NULL DEFAULT '';
ALTER TABLE owners ADD COLUMN deployment_region varchar(100) NOT NULL DEFAULT '';
ALTER TABLE owners ADD COLUMN deployment_city varchar(100) NOT NULL DEFAULT '';

-- +goose Down
-- Downgrade discards the persisted manual map location override.
ALTER TABLE owners DROP COLUMN deployment_city;
ALTER TABLE owners DROP COLUMN deployment_region;
ALTER TABLE owners DROP COLUMN deployment_country_code;
ALTER TABLE owners DROP COLUMN deployment_longitude;
ALTER TABLE owners DROP COLUMN deployment_latitude;
ALTER TABLE owners DROP COLUMN deployment_location_mode;

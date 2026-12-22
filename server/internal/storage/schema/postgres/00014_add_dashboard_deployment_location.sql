-- Goose wraps each direction and its version record in a transaction.

-- +goose Up
ALTER TABLE owners ADD COLUMN deployment_location_mode varchar(16) NOT NULL DEFAULT 'auto';
ALTER TABLE owners ADD COLUMN deployment_latitude double precision;
ALTER TABLE owners ADD COLUMN deployment_longitude double precision;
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
